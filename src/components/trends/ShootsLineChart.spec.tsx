import { fireEvent, render, screen } from "@testing-library/react";
import { type IShootChartData } from "@/models";
import ShootsLineChart from "./ShootsLineChart";
import { Theme } from "@radix-ui/themes";

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = jest.fn();
  global.ResizeObserver = jest.fn().mockImplementation(() => ({ observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() }));
});

jest.mock("@/clubs", () => ({
  CLUBS: {
    carrowmore: {
      id: "carrowmore",
      name: "Carrowmore Archery",
      totalStations: 18,
    },
    testclub: {
      id: "testclub",
      name: "Test Club",
      totalStations: 6,
    },
  },
}));

jest.mock("recharts", () => ({
  CartesianGrid: () => null,
  Dot: () => null,
  Line: ({ connectNulls }: { connectNulls?: boolean }) =>
    <span data-connect-nulls={connectNulls} />,
  LineChart: ({
    data,
    children,
  }: {
    data: unknown[];
    children: React.ReactNode;
  }) => (
    <div data-testid="line-chart" data-points={data.length} data-rows={JSON.stringify(data)}>
      {children}
    </div>
  ),
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

const chartData: IShootChartData[] = [
  {
    id: "shoot-1",
    clubId: "carrowmore",
    createdAt: "2026-01-01T00:00:00.000Z",
    completed: true,
    totalStations: 18,
    participant: {
      id: "participant-1",
      user: "user-1",
      pegColor: "yellow",
      totalScore: 50,
      scoredCount: 3,
      scores: [
        { id: "score-1", roundNumber: 1, score: 20 },
        { id: "score-2", roundNumber: 2, score: 16 },
        { id: "score-3", roundNumber: 3, score: 14 },
      ],
    },
  },
  {
    id: "shoot-2",
    clubId: "testclub",
    createdAt: "2026-01-02T00:00:00.000Z",
    completed: true,
    totalStations: 6,
    participant: {
      id: "participant-2",
      user: "user-1",
      pegColor: "blue",
      totalScore: 18,
      scoredCount: 2,
      scores: [
        { id: "score-4", roundNumber: 1, score: 10 },
        { id: "score-5", roundNumber: 2, score: 8 },
      ],
    },
  },
];

describe("ShootsLineChart", () => {
  it("keeps station 24 available for older Carrowmore rounds", () => {
    const older = {
      ...chartData[0], id: "wa", totalStations: 24,
      participant: { ...chartData[0].participant, scores: [{ id: "last", roundNumber: 24, score: 21 }] },
    };
    render(<Theme><ShootsLineChart data={[older, chartData[0]]} /></Theme>);
    fireEvent.click(screen.getByRole("button", { name: "Show station 24 trend" }));
    const station = screen.getAllByTestId("line-chart")[1];
    expect(JSON.parse(station.dataset.rows!)).toMatchObject([{ score: 21 }, { score: null }]);
  });

  it("counts a miss, skips missing scores and finds stations by number in stored order", () => {
    const data = [
      chartData[0],
      { ...chartData[1], participant: { ...chartData[1].participant, scores: [], totalScore: 0 } },
      {
        ...chartData[1],
        id: "shoot-3",
        createdAt: "2026-01-03T00:00:00.000Z",
        participant: {
          ...chartData[1].participant,
          totalScore: 8,
          scores: [
            { id: "a", roundNumber: 2, score: 8 },
            { id: "b", roundNumber: 1, score: 0 },
          ],
        },
      },
    ];
    render(<Theme><ShootsLineChart data={data} /></Theme>);
    const [total, station] = screen.getAllByTestId("line-chart");
    expect(JSON.parse(total.dataset.rows!)).toMatchObject([{ score: 50 }, { score: 0 }, { score: 8 }]);
    expect(JSON.parse(station.dataset.rows!)).toMatchObject([
      { score: 20, pegColor: "yellow" }, { score: null }, { score: 0, pegColor: "blue" },
    ]);
    expect(station.querySelector('[data-connect-nulls="true"]')).toBeInTheDocument();
    expect(screen.getByText("+8 from previous")).toBeInTheDocument();
    const [overallAverage, stationAverage] = screen.getAllByText("Average");
    expect(overallAverage.parentElement).toHaveTextContent("Average19");
    expect(stationAverage.parentElement).toHaveTextContent("Average10");

    fireEvent.click(screen.getByRole("button", { name: "Show station 4 trend" }));
    expect(stationAverage.parentElement).toHaveTextContent("Average-");
    expect(screen.getAllByText("Best")[1].parentElement).toHaveTextContent("Best-");
  });

  it("filters score and station charts by selected club", () => {
    render(<Theme><ShootsLineChart data={chartData} /></Theme>);

    expect(screen.getByRole("combobox", { name: "Clubs" })).toHaveTextContent("All clubs");
    expect(screen.getByText("-32 from previous")).toBeInTheDocument();
    expect(screen.getAllByTestId("line-chart")).toEqual([
      expect.objectContaining({ dataset: expect.objectContaining({ points: "2" }) }),
      expect.objectContaining({ dataset: expect.objectContaining({ points: "2" }) }),
    ]);

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Clubs" }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Carrowmore Archery" }));

    expect(
      screen.getByRole("combobox", { name: "Clubs" }),
    ).toHaveTextContent("Carrowmore Archery");
    expect(screen.getByText("First result")).toBeInTheDocument();
    expect(screen.getAllByTestId("line-chart")).toEqual([
      expect.objectContaining({ dataset: expect.objectContaining({ points: "1" }) }),
      expect.objectContaining({ dataset: expect.objectContaining({ points: "1" }) }),
    ]);
  });

  it("uses the selected club station count for station trend pills", () => {
    render(<Theme><ShootsLineChart data={chartData} /></Theme>);

    expect(
      screen.getByRole("button", { name: "Show station 18 trend" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show station 18 trend" }));

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Clubs" }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Test Club" }));

    expect(
      screen.getByRole("button", { name: "Show station 6 trend" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("button", { name: "Show station 7 trend" }),
    ).not.toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Clubs" }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "All clubs" }));
    expect(screen.getByRole("button", { name: "Show station 18 trend" })).toHaveAttribute("aria-pressed", "true");
  });
});
