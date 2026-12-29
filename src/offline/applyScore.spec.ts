import { createTestShootData } from "@/testFixtures/shoot";
import { applyScore } from "./applyScore";

const createdAt = Date.parse("2026-01-01T10:00:00Z");
const edit = { participantId: "participant-1", roundNumber: 1, score: 20, createdAt };

describe("applyScore", () => {
  it("counts a miss, replaces a corrected score and clears the last score", () => {
    const shoot = createTestShootData({ __v: 7 });
    const original = createTestShootData({ __v: 7 });
    const empty = applyScore(shoot, { ...edit, score: null });
    const miss = applyScore(empty, { ...edit, score: 0 });
    const corrected = applyScore(miss, { ...edit, score: 14, createdAt: createdAt + 1000 });
    const cleared = applyScore(corrected, { ...edit, score: null });

    expect(shoot).toEqual(original);
    expect(miss).toMatchObject({
      scoredCount: 1, firstScoredAt: new Date(createdAt),
      participants: [{ totalScore: 0, scoredCount: 1 }],
    });
    expect(miss.participants[0].scores[0]).toMatchObject({ score: 0, scoredAt: new Date(createdAt) });
    expect(corrected).toMatchObject({
      __v: 7, scoredCount: 1, firstScoredAt: new Date(createdAt + 1000),
      participants: [{ totalScore: 14, scoredCount: 1 }],
    });
    expect(cleared).toMatchObject({
      __v: 7, scoredCount: 0, firstScoredAt: null,
      participants: [{ totalScore: 0, scoredCount: 0 }],
    });
    expect(cleared.participants[0].scores[0]).toMatchObject({ score: null, scoredAt: null });
  });

  it("finds the next earliest score across archers after a correction or clear", () => {
    const [archer] = createTestShootData().participants;
    const other = {
      ...archer, id: "participant-2",
      scores: [{ roundNumber: 1, score: 20, scoredAt: "2026-01-01T11:01:00+01:00" }],
    };
    const shoot = createTestShootData({
      participantCount: 2, totalScoreSlots: 4, scoredCount: 3,
      participants: [{
        ...archer, totalScore: 27.5, scoredCount: 2,
        scores: [
          { roundNumber: 1, score: 20, scoredAt: new Date(createdAt) },
          { roundNumber: 2, score: 7.5, scoredAt: new Date(createdAt + 120000) },
        ],
      }, other],
    });

    const corrected = applyScore(shoot, { ...edit, score: 14, createdAt: createdAt + 180000 });
    const cleared = applyScore(shoot, { ...edit, score: null });
    expect(corrected.firstScoredAt).toEqual(new Date(createdAt + 60000));
    expect(corrected.scoredCount).toBe(3);
    expect(corrected.participants[0].totalScore).toBe(21.5);
    expect(cleared.firstScoredAt).toEqual(new Date(createdAt + 60000));
    expect(cleared.scoredCount).toBe(2);
    expect(cleared.participants[0]).toMatchObject({ totalScore: 7.5, scoredCount: 1 });
    expect(cleared.participants[1]).toBe(other);
  });

  it("leaves the shoot untouched for an unknown participant or round", () => {
    const shoot = createTestShootData();
    expect(applyScore(shoot, { ...edit, participantId: "unknown" })).toBe(shoot);
    expect(applyScore(shoot, { ...edit, roundNumber: 99 })).toBe(shoot);
  });
});
