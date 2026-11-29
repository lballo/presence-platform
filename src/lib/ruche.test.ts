import { describe, expect, it } from "vitest";
import { HIVE_RANKS, hiveLevel } from "./ruche";

describe("Ma vie dans la ruche", () => {
  it("160 miels : Bâtisseuse, encore 90 pour devenir Nourricière (maquette de Laura)", () => {
    const l = hiveLevel(160);
    expect(l.current.name).toBe("Bâtisseuse");
    expect(l.next?.name).toBe("Nourricière");
    expect(l.toNext).toBe(90);
    expect(l.pct).toBe(40);
    expect(l.rank).toBe(1);
    expect(`pour devenir ${l.next?.name}, ${l.next?.role}.`).toBe("pour devenir Nourricière, qui aide les autres dans l’entraide et les retours vidéo.");
  });
  it("on commence Butineuse, et le palier atteint compte", () => {
    expect(hiveLevel(0).current.name).toBe("Butineuse");
    expect(hiveLevel(-5).current.name).toBe("Butineuse");
    expect(hiveLevel(100).current.name).toBe("Bâtisseuse");
    expect(hiveLevel(499).current.name).toBe("Nourricière");
    expect(hiveLevel(500).current.name).toBe("Éclaireuse");
  });
  it("la Reine mère ne s'atteint pas avec du miel : Gardien·ne du temple est le dernier palier", () => {
    const l = hiveLevel(5000);
    expect(l.current.name).toBe("Gardien·ne du temple");
    expect(l.next).toBeNull();
    expect(l.toNext).toBe(0);
    expect(HIVE_RANKS.at(-1)).toMatchObject({ name: "Reine mère", min: null });
  });
});
