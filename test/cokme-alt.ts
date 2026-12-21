import { BrowserDriver } from "../kaynak/packages/core/src/kurum/browser-driver"
await BrowserDriver.get().open("http://localhost:9101/"); console.log("acik"); await Bun.sleep(60000)
