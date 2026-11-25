"use client";

import type { ComponentPropsWithRef, MouseEvent } from "react";

export function isTaskSelectionGesture(event: Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey">) {
  return event.ctrlKey || event.metaKey || event.shiftKey;
}

type TaskSelectionButtonProps = Omit<ComponentPropsWithRef<"button">, "type" | "onClick" | "onMouseDown" | "onSelect"> & {
  onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
  onSelect: (range: boolean) => void;
};

export function TaskSelectionButton({ onOpen, onSelect, ...props }: TaskSelectionButtonProps) {
  return <button
    {...props}
    type="button"
    onMouseDown={event => {
      // Pointer selection should leave keyboard focus where it was.
      if (event.button === 0 && isTaskSelectionGesture(event)) event.preventDefault();
    }}
    onClick={event => {
      if (isTaskSelectionGesture(event)) {
        event.preventDefault();
        onSelect(event.shiftKey);
      } else {
        onOpen(event);
      }
    }}
  />;
}
