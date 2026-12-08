// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./ConfirmDialog";

afterEach(cleanup);

function renderDialog(open: boolean, handlers = { onConfirm: vi.fn(), onCancel: vi.fn() }) {
  render(
    <ConfirmDialog open={open} title="Replace topology?" confirmLabel="Replace" {...handlers}>
      <p>This cannot be undone.</p>
    </ConfirmDialog>,
  );
  return handlers;
}

describe("ConfirmDialog", () => {
  it("is labelled by its title and description and focuses Cancel", () => {
    renderDialog(true);
    const dialog = screen.getByRole("dialog", { name: "Replace topology?" });
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("This cannot be undone.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Annuleren");
  });

  it("confirms, cancels and treats Escape as cancel", async () => {
    const handlers = renderDialog(true);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(handlers.onConfirm).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Annuleren" }));
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(2);
  });

  it("renders nothing interactive while closed", () => {
    renderDialog(false);
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
  });
});
