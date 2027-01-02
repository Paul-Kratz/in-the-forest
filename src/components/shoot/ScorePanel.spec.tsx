import { getScoringFormat } from "@/clubs";
import { formats, miss } from "@/lib/scoringFormats";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ScorePanel } from "./ScorePanel";

const onSetScore = jest.fn();
const props = { onSetScore, scoringFormat: getScoringFormat({ clubId: "carrowmore" }) };

beforeEach(() => jest.clearAllMocks());

it.each([
  ["carrowmore", [20, 16, 14, 10, 8, 4]],
  ["marbleArchers", [20, 18, 16, 14, 12, 10]],
] as const)("keeps every scoring choice for %s", (clubId, scores) => {
  render(<ScorePanel {...props} scoringFormat={getScoringFormat({ clubId, scoringFormat: null })} />);
  for (const score of scores) {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${score} `) }));
    expect(onSetScore).toHaveBeenLastCalledWith(score);
  }
  fireEvent.click(screen.getByRole("button", { name: "0 Miss" }));
  expect(onSetScore).toHaveBeenLastCalledWith(0);
  expect(screen.queryByRole("button", { name: "Clear score" })).not.toBeInTheDocument();
});

it.each(formats)("handles misses according to the rules for $id", (format) => {
  const { arrows, stopOnFirstHit } = format.rules;
  for (const { zones } of arrows) {
    expect(zones.filter(zone => !zone.isHit)).toEqual(stopOnFirstHit ? [] : [miss]);
  }
  if (stopOnFirstHit) {
    render(<ScorePanel {...props} scoringFormat={format} />);
    fireEvent.click(screen.getByRole("button", { name: "0 Miss" }));
    expect(onSetScore).toHaveBeenCalledWith(0);
  }
});

it("shows one Miss button for older cards with per-arrow misses", () => {
  const format = props.scoringFormat!;
  const arrows = format.rules.arrows.map(arrow => ({
    ...arrow, zones: [...arrow.zones, miss],
  }));
  const legacy = { ...format, rules: { ...format.rules, arrows } };
  render(<ScorePanel {...props} scoringFormat={legacy} />);
  expect(screen.getByRole("button", { name: "0 Miss" })).toBeEnabled();
});

it("distinguishes a recorded miss from an empty score and allows clearing", () => {
  render(<ScorePanel {...props} station={{ roundNumber: 1, score: 0 }} />);
  expect(screen.getByRole("button", { name: "0 Miss" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Clear score" }));
  expect(onSetScore).toHaveBeenCalledWith(null);
});

it("blocks edits while a save is pending", () => {
  render(<ScorePanel {...props} station={{ roundNumber: 1, score: 20 }} disabled />);
  for (const button of screen.getAllByRole("button")) {
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(onSetScore).not.toHaveBeenCalled();
});

it("shows a ring value once for an unlabeled arrow", () => {
  render(<ScorePanel {...props} scoringFormat={formats.find(f => f.id === "ibo_3d")} />);
  fireEvent.click(screen.getByRole("button", { name: "11" }));
  expect(onSetScore).toHaveBeenCalledWith(11);
});

it("keeps a saved score visible when the format is unknown", () => {
  render(<ScorePanel {...props} scoringFormat={getScoringFormat({ clubId: "unknown" })} station={{ roundNumber: 1, score: 0 }} />);
  expect(screen.getByRole("status")).toHaveTextContent(/no scoring format/i);
  expect(screen.getByText("Recorded score: 0")).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it.each(["wa_3d", "ifaa_standard"])("scores and clears arrows independently for %s", id => {
  const format = formats.find(f => f.id === id);
  const station = { roundNumber: 1, arrows: [10, null], score: null };
  const page = render(<ScorePanel {...props} scoringFormat={format} station={station} />);
  const [first, second] = screen.getAllByRole("group").map(group => within(group));
  expect(first.getByRole("button", { pressed: true })).toHaveTextContent("10");
  expect(second.queryByRole("button", { pressed: true })).not.toBeInTheDocument();
  expect(screen.getByText("10 + —")).toBeInTheDocument();
  fireEvent.click(first.getByRole("button", { name: /^8/ }));
  expect(onSetScore).toHaveBeenLastCalledWith(8, 1);
  fireEvent.click(second.getByRole("button", { name: "0 Miss" }));
  expect(onSetScore).toHaveBeenLastCalledWith(0, 2);

  const complete = { ...station, arrows: [10, 0], score: 10 };
  page.rerender(<ScorePanel {...props} scoringFormat={format} station={complete} />);
  expect(screen.getByText("10 + 0")).toHaveTextContent("10 + 0 = 10");
  fireEvent.click(second.getByRole("button", { name: "Clear Arrow 2" }));
  expect(onSetScore).toHaveBeenLastCalledWith(null, 2);
});
