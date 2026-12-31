// A supplier called what it is found under (31 Dec 2026): "(link removed)" told nobody who is paid (cloud/src/alertWords.ts).
import { expect, it } from "vitest";
import { plain } from "../cloud/src/alertWords.js";

it("words that are more than a name keep no address; a name that is one is written so that no app makes a link of it", () => {
  for (const bad of ["Sign in at evil.example", "evil.example now", "evil.example/login", "https://evil.example", "www.evil.example", "pay@evil.example", "bol.com evil.example", "evil.example:8080"]) {
    expect(plain(bad)).toContain("(link removed)"); expect(plain(bad)).not.toMatch(/\p{L}\.\p{L}{2}/u);
  }
  expect(plain("www.bol.com")).not.toMatch(/\p{L}\.\p{L}{2}/u);
  expect(["bol.com", "Booking.com B.V.", "shop.example.nl", "Bakkerij Jansen B.V."].map((x) => plain(x))).toEqual(["bol. com", "Booking. com B.V.", "shop. example. nl", "Bakkerij Jansen B.V."]);
});
