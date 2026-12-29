import { TestEnvironment } from "jest-environment-jsdom";

export default class WebTestEnvironment extends TestEnvironment {
  async setup() {
    await super.setup();
    // JSDOM does not expose these Node globals.
    Object.assign(this.global, {
      Headers: globalThis.Headers,
      Request: globalThis.Request,
      Response: globalThis.Response,
      TextDecoder: globalThis.TextDecoder,
      TextEncoder: globalThis.TextEncoder,
      setImmediate: globalThis.setImmediate,
      clearImmediate: globalThis.clearImmediate,
    });
  }
}
