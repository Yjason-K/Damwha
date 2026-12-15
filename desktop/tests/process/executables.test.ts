import { describe, expect, it } from "vitest";
import { searchDirs } from "../../src/process/executables";

describe("searchDirs", () => {
  it("expands {HOME} and keeps the documented order", () => {
    const dirs = searchDirs("/Users/x");
    expect(dirs[0]).toBe("/opt/homebrew/bin");
    expect(dirs).toContain("/Users/x/.local/bin");
    expect(dirs).toContain("/usr/local/bin");
    expect(dirs.at(-1)).toBe("/sbin");
  });

  it("puts extra dirs first", () => {
    expect(searchDirs("/Users/x", ["/opt/mine"])[0]).toBe("/opt/mine");
  });

  it("drops duplicates, keeping the earliest position", () => {
    const dirs = searchDirs("/Users/x", ["/usr/local/bin"]);
    expect(dirs[0]).toBe("/usr/local/bin");
    expect(dirs.filter((d) => d === "/usr/local/bin")).toHaveLength(1);
  });
});
