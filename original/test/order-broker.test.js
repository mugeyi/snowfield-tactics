import test from "node:test";
import assert from "node:assert/strict";
import { OrderBroker, OrderQueueCapacityError } from "../src/order-broker.js";

test("M5 30 custom-ID commands page in order without gaps or duplicates", () => {
  const broker = new OrderBroker();
  broker.startSession();
  const originalIds = Array.from({ length: 30 }, (_, index) => `agent-custom-${index + 1}`);
  for (const customId of originalIds) {
    const [accepted] = broker.submit({
      id: customId,
      type: "order",
      side: "enemy",
      group: "infantry",
      action: "charge"
    });
    assert.equal(accepted.id, customId);
  }

  const first = broker.read(0, 25);
  assert.equal(first.orders.length, 25);
  assert.equal(first.cursor, 25);
  assert.equal(first.latestSequence, 30);
  assert.deepEqual(
    first.orders.map((order) => order.sequence),
    Array.from({ length: 25 }, (_, index) => index + 1)
  );

  const second = broker.read(first.cursor, 25);
  assert.equal(second.orders.length, 5);
  assert.equal(second.cursor, 30);
  assert.equal(second.latestSequence, 30);
  assert.deepEqual(second.orders.map((order) => order.sequence), [26, 27, 28, 29, 30]);

  const allOrders = [...first.orders, ...second.orders];
  assert.deepEqual(allOrders.map((order) => order.id), originalIds);
  assert.deepEqual(
    allOrders.map((order) => order.sequence),
    Array.from({ length: 30 }, (_, index) => index + 1)
  );
});

test("M5 cursor represents only actually delivered commands", () => {
  const broker = new OrderBroker();
  broker.startSession();
  broker.submit(Array.from({ length: 7 }, (_, index) => ({
    type: "order",
    side: "player",
    group: "all",
    action: index % 2 ? "hold" : "charge"
  })));

  const page = broker.read(0, 3);
  assert.equal(page.cursor, 3);
  assert.equal(page.latestSequence, 7);

  const oneAtATime = broker.read(3, 1);
  assert.equal(oneAtATime.cursor, 4);
  assert.equal(oneAtATime.latestSequence, 7);
  assert.equal(broker.read(7, 25).cursor, 7);
});

test("M5 server sequence is independent from custom client IDs", () => {
  const broker = new OrderBroker();
  broker.startSession();
  const [first] = broker.submit({ id: "not-a-number", type: "order" });
  const [second] = broker.submit({ id: "999999", type: "order" });
  const [generated] = broker.submit({ type: "order" });

  assert.equal(first.sequence, 1);
  assert.equal(second.sequence, 2);
  assert.equal(generated.sequence, 3);
  assert.equal(generated.id, "order-3");
  assert.deepEqual(broker.read(0, 2).orders.map((order) => order.sequence), [1, 2]);
});

test("M5 a new battle session clears old commands but keeps global sequencing", () => {
  const broker = new OrderBroker();
  broker.startSession();
  for (let index = 1; index <= 30; index += 1) {
    broker.submit({ id: `old-${index}`, type: "order" });
  }
  assert.equal(broker.read(0, 25).cursor, 25);

  const session = broker.startSession();
  assert.equal(session.session, "session-2");
  const oldReplay = broker.read(0, 25);
  assert.equal(oldReplay.orders.length, 0);
  assert.equal(oldReplay.session, "session-2");

  const [newOrder] = broker.submit({ id: "new-battle-order", type: "order" });
  assert.equal(newOrder.session, "session-2");
  assert.equal(newOrder.sequence, 31);
  const current = broker.read(0, 25);
  assert.equal(current.orders.length, 1);
  assert.equal(current.orders[0].id, "new-battle-order");
  assert.equal(current.cursor, 31);
});

test("M5 queue capacity rejects new commands instead of silently dropping pending ones", () => {
  const broker = new OrderBroker({ capacity: 2 });
  broker.startSession();
  broker.submit({ id: "one", type: "order" });
  broker.submit({ id: "two", type: "order" });
  assert.throws(
    () => broker.submit({ id: "three", type: "order" }),
    (error) => error instanceof OrderQueueCapacityError && error.code === "ORDER_QUEUE_FULL"
  );
  assert.deepEqual(broker.read(0, 10).orders.map((order) => order.id), ["one", "two"]);
});

test("M5 oversized command batches are rejected rather than partially dropped", () => {
  const broker = new OrderBroker();
  broker.startSession();
  assert.throws(
    () => broker.submit(Array.from({ length: 101 }, (_, index) => ({
      id: `bulk-${index}`,
      type: "order"
    }))),
    /at most 100/
  );
  assert.equal(broker.sequence, 0);
  assert.equal(broker.read(0, 100).orders.length, 0);
});
