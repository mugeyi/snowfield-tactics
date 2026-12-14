/* Battle-record rules identity compatibility for the static web page.
   Also usable as CommonJS in Node tests (the browser gets window.SnowfieldReviewRules).
   This module only describes identity; it never loads another rules engine. */
(function(root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SnowfieldReviewRules = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function() {
  "use strict";
  var CURRENT = Object.freeze({
    id: "snowfield-tactics-headless",
    version: "d2.1-m01",
    engineVersion: "d2.1",
    baselineTag: "stable-2026-12-15-b-c-d1"
  });
  function clone(identity) {
    return {
      id: identity.id,
      version: identity.version,
      engineVersion: identity.engineVersion,
      baselineTag: identity.baselineTag
    };
  }
  function currentIdentity() { return clone(CURRENT); }
  function classify(identity) {
    if (!identity || typeof identity !== "object" || Array.isArray(identity) ||
        typeof identity.id !== "string" || !identity.id ||
        typeof identity.version !== "string" || !identity.version) {
      return { status: "unknown", compatible: false };
    }
    var compatible = identity.id === CURRENT.id &&
      identity.version === CURRENT.version &&
      identity.engineVersion === CURRENT.engineVersion &&
      identity.baselineTag === CURRENT.baselineTag;
    return { status: compatible ? "current" : "incompatible", compatible: compatible };
  }
  function classifyRecord(record) {
    return classify(record && record.rulesIdentity);
  }
  return Object.freeze({
    CURRENT_IDENTITY: CURRENT,
    currentIdentity: currentIdentity,
    classify: classify,
    classifyRecord: classifyRecord
  });
});
