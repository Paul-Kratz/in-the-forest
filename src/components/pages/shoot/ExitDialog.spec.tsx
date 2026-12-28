import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Cookies from "js-cookie";
import { Theme } from "@radix-ui/themes";
import { Shoot } from "@/models";
import { createTestShootData } from "@/testFixtures/shoot";
import { ExitDialog } from "./ExitDialog";

const mockMutateAsync = jest.fn();
const mockPush = jest.fn();
jest.mock("@/hooks/queries", () => ({ useUpdateShoot: () => ({ mutateAsync: mockMutateAsync }) }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("js-cookie", () => ({ remove: jest.fn(), set: jest.fn() }));

const renderExitDialog = (notes: string | null = null, finished = false) => {
  render(<Theme><ExitDialog shoot={Shoot.from(createTestShootData({ notes }), "user-1")} isShootFinished={finished} triggerComponent={<button>Open dialog</button>} /></Theme>);
  fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
};
beforeEach(() => { jest.clearAllMocks(); mockMutateAsync.mockResolvedValue(undefined); });

it("allows cancelling without saving or clearing the active shoot cookie", () => {
  renderExitDialog();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(mockMutateAsync).not.toHaveBeenCalled(); expect(Cookies.remove).not.toHaveBeenCalled();
  expect(Cookies.set).not.toHaveBeenCalled();
});

it.each([false, true])("preserves notes and updates resume state only after saving, finished=%s", async (finished) => {
  renderExitDialog("Existing notes", finished);
  expect(screen.getByRole("textbox", { name: /Notes/ })).toHaveValue("Existing notes");
  fireEvent.click(screen.getByRole("button", { name: finished ? "Save & Finish" : "Save & Exit" }));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/"));
  if (finished) {
    expect(Cookies.remove).toHaveBeenCalledWith("active_shoot");
    expect(Cookies.set).not.toHaveBeenCalled();
  } else {
    expect(Cookies.set).toHaveBeenCalledWith("active_shoot", "shoot-1");
    expect(Cookies.remove).not.toHaveBeenCalled();
  }
  expect(mockMutateAsync).toHaveBeenCalledWith({ shootId: "shoot-1", expectedVersion: createTestShootData().__v, completed: finished });
  expect(mockMutateAsync.mock.calls[0][0]).not.toHaveProperty("notes");
  expect(mockPush).toHaveBeenCalledWith("/");
});

it("never submits an untouched blank field when finishing a stale shoot", async () => {
  renderExitDialog(null, true);
  fireEvent.click(screen.getByRole("button", { name: "Save & Finish" }));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/"));
  expect(mockMutateAsync.mock.calls[0][0]).not.toHaveProperty("notes");
});

it("shows refreshed notes until edited, discards cancelled edits and allows an explicit clear", async () => {
  const dialog = (notes: string | null) => (
    <Theme>
      <ExitDialog shoot={Shoot.from(createTestShootData({ notes }), "user-1")}
        isShootFinished triggerComponent={<button>Open dialog</button>} />
    </Theme>
  );
  const { rerender } = render(dialog(null));
  fireEvent.click(screen.getByText("Open dialog"));
  rerender(dialog("Saved before resuming"));
  expect(screen.getByRole("textbox")).toHaveValue("Saved before resuming");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Draft" } });
  rerender(dialog("New saved value"));
  expect(screen.getByRole("textbox")).toHaveValue("Draft");
  fireEvent.click(screen.getByText("Cancel"));
  fireEvent.click(screen.getByText("Open dialog"));
  expect(screen.getByRole("textbox")).toHaveValue("New saved value");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
  fireEvent.click(screen.getByText("Save & Finish"));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/"));
  expect(mockMutateAsync).toHaveBeenCalledWith({ shootId: "shoot-1", expectedVersion: createTestShootData().__v, notes: "", completed: true });
});

it("retains the dialog and edited notes after failure, without clearing the cookie", async () => {
  mockMutateAsync.mockRejectedValue(new Error("Save failed")); renderExitDialog();
  fireEvent.change(screen.getByRole("textbox", { name: /Notes/ }), { target: { value: "A wet afternoon" } });
  fireEvent.click(screen.getByRole("button", { name: "Save & Exit" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be saved");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: /Notes/ })).toHaveValue("A wet afternoon");
  expect(Cookies.remove).not.toHaveBeenCalled(); expect(mockPush).not.toHaveBeenCalled();
  expect(Cookies.set).not.toHaveBeenCalled();
});

it("keeps Cancel available when scores become pending with the dialog open", () => {
  const shoot = Shoot.from(createTestShootData(), "user-1");
  const dialog = render(<Theme><ExitDialog shoot={shoot} defaultOpen /></Theme>);
  const save = screen.getByRole("button", { name: "Save & Exit" });
  expect(save).toBeEnabled();
  dialog.rerender(<Theme><ExitDialog shoot={shoot} defaultOpen disableSave /></Theme>);
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(mockMutateAsync).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
});

it("prevents closing or resubmitting while saving", () => {
  mockMutateAsync.mockReturnValue(new Promise(() => {})); renderExitDialog();
  fireEvent.click(screen.getByRole("button", { name: "Save & Exit" }));
  const dialog = screen.getByRole("dialog");
  for (const button of within(dialog).getAllByRole("button")) expect(button).toBeDisabled();
  expect(screen.getByRole("textbox")).toBeDisabled();
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(mockMutateAsync).toHaveBeenCalledTimes(1);
});
