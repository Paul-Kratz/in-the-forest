import "@testing-library/jest-dom";

// Next installs its timer wrappers in these modules. Give each suite its own
// exports so a wrapper cannot retain the previous suite's Jest globals.
jest.mock("node:timers", () => ({ ...jest.requireActual("node:timers") }));
jest.mock("node:timers/promises", () => ({ ...jest.requireActual("node:timers/promises") }));
