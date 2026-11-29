import { describe, expect, it } from "vitest";
import { groupSections } from "./nav.ts";

describe("groupSections", () => {
  it("sorts the sections on the page into the three groups, in the nav's order", () => {
    const groups = groupSections([
      { id: "identity", title: "Identity" },
      { id: "karakeep", title: "Karakeep" },
      { id: "feed", title: "Feed" },
      { id: "summaries", title: "Summaries", scope: "everyone" },
      { id: "llm", title: "LLM providers", scope: "admin" },
      { id: "tokens", title: "Access tokens" },
    ]);
    expect(groups.map((g) => [g.title, g.entries.map((e) => e.id)])).toEqual([
      ["You", ["identity", "tokens"]],
      ["Integrations", ["karakeep", "feed"]],
      ["Service", ["summaries", "llm"]],
    ]);
  });

  it("leaves out a group none of whose sections rendered", () => {
    const groups = groupSections([{ id: "identity", title: "Identity" }]);
    expect(groups.map((g) => g.title)).toEqual(["You"]);
  });

  it("lists a section it does not know under Service", () => {
    const groups = groupSections([{ id: "something-new", title: "Something new" }]);
    expect(groups).toEqual([{ title: "Service", entries: [{ id: "something-new", title: "Something new" }] }]);
  });
});
