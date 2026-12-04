import { regexMatches } from "./rules.js";

self.onmessage = (e) => {
  const { regexes, url } = e.data;
  self.postMessage(regexes.map((r) => regexMatches(r, url)));
};
