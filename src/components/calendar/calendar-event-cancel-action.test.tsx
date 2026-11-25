import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ButtonProps } from "@/components/ui/button";
import messages from "../../../messages/en.json";
import { CalendarEventCancelAction } from "./calendar-event-cancel-action";

const captured = vi.hoisted(() => { const state: { button?: ButtonProps } = {}; return state; });
vi.mock("@/components/ui/button", () => ({ Button: (props: ButtonProps) => { captured.button = props; return createElement("button", props); } }));
vi.mock("@/components/ui/tooltip", () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => children }));

function render(occurrence = false) {
  const confirm = vi.fn();
  renderToStaticMarkup(<NextIntlClientProvider locale="en" timeZone="Europe/Kyiv" messages={messages}><CalendarEventCancelAction disabled={false} occurrence={occurrence} onConfirm={confirm} /></NextIntlClientProvider>);
  return confirm;
}

// Only the event fields consumed by the handlers are needed without a browser DOM.
function invoke(handler: unknown, event: object = {}) {
  if (typeof handler !== "function") throw new Error("Expected a button event handler");
  Reflect.apply(handler, undefined, [event]);
}
const pointer = () => ({ button: 0, isPrimary: true, pointerId: 1, currentTarget: { setPointerCapture: vi.fn() } });
const release = () => ({ isPrimary: true, preventDefault: vi.fn() });
beforeEach(() => { vi.useFakeTimers(); captured.button = undefined; });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("Calendar cancellation hold release", () => {
  it.each([false, true])("waits for pointer release after a completed hold and confirms once (occurrence=%s)", (occurrence) => {
    const confirm = render(occurrence);
    invoke(captured.button?.onPointerDown, pointer());
    vi.advanceTimersByTime(1200);
    expect(confirm).not.toHaveBeenCalled();
    invoke(captured.button?.onPointerUp, { isPrimary: false, preventDefault: vi.fn() });
    expect(confirm).not.toHaveBeenCalled();
    invoke(captured.button?.onPointerUp, release());
    expect(confirm).toHaveBeenCalledExactlyOnceWith(occurrence ? "this" : "series");
    invoke(captured.button?.onPointerUp, release());
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("cancels a short tap or an interrupted touch, including after the hold threshold", () => {
    const confirm = render();
    invoke(captured.button?.onPointerDown, pointer());
    vi.advanceTimersByTime(300);
    invoke(captured.button?.onPointerUp, release());
    vi.advanceTimersByTime(1000);
    invoke(captured.button?.onPointerDown, pointer());
    vi.advanceTimersByTime(1000);
    invoke(captured.button?.onPointerCancel);
    invoke(captured.button?.onPointerUp, release());
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each(["Enter", " "])("waits for %j release and ignores key repeats", (key) => {
    const confirm = render();
    invoke(captured.button?.onKeyDown, { key, repeat: false, preventDefault: vi.fn() });
    vi.advanceTimersByTime(1000);
    invoke(captured.button?.onKeyDown, { key, repeat: true, preventDefault: vi.fn() });
    expect(confirm).not.toHaveBeenCalled();
    invoke(captured.button?.onKeyUp, { key, preventDefault: vi.fn() });
    expect(confirm).toHaveBeenCalledExactlyOnceWith("series");
  });
});
