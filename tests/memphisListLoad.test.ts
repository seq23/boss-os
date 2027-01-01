import { describe, expect, it } from "vitest";
import { listRows } from "../scripts/ops/outreach-load.mjs";

// The one-off list loader reads a private CSV on her Mac. Invented data only: the repo is public.
describe("outreach-load reads the list's own columns", () => {
  it("keeps email, organisation, group and page URL, with quoted commas intact", () => {
    const csv = 'organisation,group,email,page URL\n"Invented Church, East",church,office@invented.example,https://invented.example/contact\n';
    expect(listRows(csv)).toEqual([
      { email: "office@invented.example", organisation: "Invented Church, East", group: "church", url: "https://invented.example/contact" },
    ]);
  });

  it("stops by name on an empty file or on missing columns, never loads half a row", () => {
    expect(() => listRows("")).toThrow(/LIST_EMPTY/);
    expect(() => listRows("organisation,email\n")).toThrow(/LIST_EMPTY/);
    expect(() => listRows("name,email\nInvented,office@invented.example\n")).toThrow(/LIST_COLUMNS/);
    expect(() => listRows("organisation,address\nInvented,office@invented.example\n")).toThrow(/LIST_COLUMNS/);
  });
});
