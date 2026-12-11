export class OrderQueueCapacityError extends Error {
  constructor(capacity) {
    super(`Order queue capacity of ${capacity} reached`);
    this.name = "OrderQueueCapacityError";
    this.code = "ORDER_QUEUE_FULL";
  }
}

export class OrderBroker {
  constructor({ capacity = 5000 } = {}) {
    this.capacity = capacity;
    this.sequence = 0;
    this.queue = [];
    this.sessionNumber = 0;
    this.session = "session-0";
    this.sessionStartedAt = Date.now();
  }

  startSession() {
    this.queue = [];
    this.sessionNumber += 1;
    this.session = `session-${this.sessionNumber}`;
    this.sessionStartedAt = Date.now();
    return this.getSession();
  }

  getSession() {
    return {
      session: this.session,
      startedAt: this.sessionStartedAt
    };
  }

  submit(input) {
    const list = Array.isArray(input)
      ? input
      : Array.isArray(input?.orders)
        ? input.orders
        : [input];
    if (list.length > 100) {
      throw new Error("A command batch may contain at most 100 orders");
    }
    const valid = list.filter((order) => order && typeof order === "object");
    if (this.queue.length + valid.length > this.capacity) {
      throw new OrderQueueCapacityError(this.capacity);
    }
    const accepted = valid.map((order) => {
      this.sequence += 1;
      return {
        ...order,
        id: order.id ?? `order-${this.sequence}`,
        sequence: this.sequence,
        session: this.session,
        receivedAt: Date.now()
      };
    });
    this.queue.push(...accepted);
    return accepted;
  }

  read(after = 0, limit = 50) {
    const safeAfter = Math.max(0, Math.floor(Number(after) || 0));
    const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)));
    const pending = this.queue.filter((order) => order.sequence > safeAfter);
    const delivered = pending.slice(0, safeLimit);
    return {
      orders: delivered,
      cursor: delivered.length > 0 ? delivered[delivered.length - 1].sequence : safeAfter,
      latestSequence: this.sequence,
      oldestSequence: this.queue[0]?.sequence ?? null,
      session: this.session
    };
  }

  health() {
    return {
      orderSequence: this.sequence,
      latestSequence: this.sequence,
      oldestSequence: this.queue[0]?.sequence ?? null,
      capacity: this.capacity,
      session: this.session,
      sessionStartedAt: this.sessionStartedAt
    };
  }
}
