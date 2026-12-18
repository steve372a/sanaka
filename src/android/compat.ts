// Imported before the configuration parser, the runtime and React on older Android WebViews.
if (typeof globalThis === 'undefined') Object.defineProperty(window, 'globalThis', { value: window });
if (!Object.hasOwn) Object.hasOwn = (target, key) => Object.prototype.hasOwnProperty.call(target, key);
if (!Object.fromEntries) Object.fromEntries = (entries: Iterable<readonly [PropertyKey, unknown]>) => {
  const result = {};
  for (const [key, value] of entries) Object.defineProperty(result, key, { value, writable: true, configurable: true, enumerable: true });
  return result;
};
// Only plain machine/template objects and the catalog are cloned in this application.
if (!window.structuredClone) window.structuredClone = value => JSON.parse(JSON.stringify(value));
if (!crypto.randomUUID) crypto.randomUUID = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
};
if (!String.prototype.replaceAll) Object.defineProperty(String.prototype, 'replaceAll', {
  configurable: true, writable: true,
  value(this: string, search: string | RegExp, replacement: string) {
    if (typeof search === 'string') return this.split(search).join(replacement);
    return this.replace(search, replacement);
  }
});
if (!Element.prototype.toggleAttribute) Element.prototype.toggleAttribute = function(name, force) {
  const enabled = force === undefined ? !this.hasAttribute(name) : force;
  if (enabled) this.setAttribute(name, ''); else this.removeAttribute(name);
  return enabled;
};
const mediaPrototype = Object.getPrototypeOf(matchMedia('all'));
if (!mediaPrototype.addEventListener && mediaPrototype.addListener) {
  mediaPrototype.addEventListener = function(_: string, handler: EventListener) { this.addListener(handler); };
  mediaPrototype.removeEventListener = function(_: string, handler: EventListener) { this.removeListener(handler); };
}
export {};
