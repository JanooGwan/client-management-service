import { readFileSync } from "node:fs";
import { initSync } from "../generated/meetly.js";

initSync({ module: readFileSync(new URL("../generated/meetly_bg.wasm", import.meta.url)) });
