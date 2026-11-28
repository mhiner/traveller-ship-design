/** One wrapper frame per actor, so nested calls restore the real type only once. */
const frames = new WeakMap();

/**
 * Present `actor` as `targetType` for the duration of `run`.
 * Nested calls keep the outermost disguise until the outermost call finishes.
 * The actor's own `type` property descriptor is restored afterwards.
 */
export function withActorType(actor, targetType, run) {
  if (!actor || !targetType) return run();
  let frame = frames.get(actor);
  if (actor.type === targetType && !frame) return run();
  if (!frame) {
    frame = {
      level: 0,
      targetType,
      descriptor: Object.getOwnPropertyDescriptor(actor, "type")
    };
    frames.set(actor, frame);
    Object.defineProperty(actor, "type", {
      configurable: true,
      enumerable: true,
      get: () => frame.targetType,
      set: () => {}
    });
  }
  frame.level += 1;
  // Restore only when the outermost call returns, including after a promise.
  const restore = () => {
    frame.level -= 1;
    if (frame.level > 0) return;
    frames.delete(actor);
    if (frame.descriptor) Object.defineProperty(actor, "type", frame.descriptor);
    else delete actor.type;
  };
  try {
    const result = run();
    if (result && typeof result.then === "function") return result.finally(restore);
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}
