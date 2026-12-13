"use client";

import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check, ChevronDown, Search } from "lucide-react";
import * as React from "react";
import { buttonVariants } from "./button";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/ui/tooltip";

export type SelectItemProps = React.HTMLAttributes<HTMLDivElement> & {
  disabled?: boolean;
  endAdornment?: React.ReactNode;
  textValue?: string;
  value: string;
};

type SelectItemElement = React.ReactElement<SelectItemProps>;

function isSelectItemElement(node: React.ReactNode): node is SelectItemElement {
  return React.isValidElement<SelectItemProps>(node) && node.type === SelectItem;
}

function collectSelectItems(children: React.ReactNode): SelectItemElement[] {
  const items: SelectItemElement[] = [];
  React.Children.forEach(children, (child) => {
    if (isSelectItemElement(child)) {
      items.push(child);
      return;
    }
    if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
      items.push(...collectSelectItems(child.props.children));
    }
  });
  return items;
}

function getNodeText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getNodeText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return getNodeText(node.props.children);
  return "";
}

export function getNextSelectValue(items: ReadonlyArray<{ disabled?: boolean; value: string }>, currentValue: string | undefined, direction: "first" | "last" | "next" | "previous") {
  const enabledItems = items.filter((item) => !item.disabled);
  if (!enabledItems.length) return undefined;
  if (direction === "first") return enabledItems[0].value;
  if (direction === "last") return enabledItems[enabledItems.length - 1].value;
  const currentIndex = enabledItems.findIndex((item) => item.value === currentValue);
  if (currentIndex < 0) return direction === "next" ? enabledItems[0].value : enabledItems[enabledItems.length - 1].value;
  const offset = direction === "next" ? 1 : -1;
  return enabledItems[(currentIndex + offset + enabledItems.length) % enabledItems.length].value;
}

type SelectContextValue = {
  getItemId: (value: string) => string;
  highlightedValue: string | undefined;
  onHighlight: (value: string) => void;
  onSelect: (value: string) => void;
  selectedValue: string | undefined;
  matchesSearch: (text: string) => boolean;
};

const SelectContext = React.createContext<SelectContextValue | null>(null);

export type SelectProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "defaultValue" | "onChange" | "value"
> & {
  children: React.ReactNode;
  contentMinWidth?: "default" | "natural";
  defaultValue?: string;
  displayValue?: React.ReactNode;
  endAdornment?: React.ReactNode;
  name?: string;
  onValueChange?: (value: string) => void;
  placeholder?: React.ReactNode;
  popoverClassName?: string;
  required?: boolean;
  remoteSearch?: {
    maxLength: number;
    onOpenChange: (open: boolean) => void;
    onQueryChange: (query: string) => void;
    status?: React.ReactNode;
    footer?: React.ReactNode;
  };
  searchEmptyMessage?: string;
  searchPlaceholder?: string;
  size?: "compact" | "default";
  value?: string;
  variant?: "default" | "secondary";
  width?: "content" | "full";
};

const Select = React.forwardRef<HTMLButtonElement, SelectProps>(function Select({ "aria-invalid": ariaInvalid, children, className, contentMinWidth = "default", defaultValue, disabled, displayValue, endAdornment, name, onClick, onKeyDown, onValueChange, placeholder, popoverClassName, remoteSearch, required, searchEmptyMessage, searchPlaceholder, size = "default", value, variant = "default", width = "full", ...triggerProps }, forwardedRef) {
  const items = collectSelectItems(children);
  const [internalValue, setInternalValue] = React.useState(defaultValue);
  const [open, setOpen] = React.useState(false);
  const [highlightedValue, setHighlightedValue] = React.useState<string>();
  const [requiredInvalid, setRequiredInvalid] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const [triggerNode, setTriggerNode] = React.useState<HTMLButtonElement | null>(null);
  const listboxId = React.useId();
  const typeaheadRef = React.useRef("");
  const typeaheadTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedValue = value !== undefined ? value : internalValue;
  const selectedItem = items.find((item) => item.props.value === selectedValue);
  const selectedLabel = selectedItem?.props.children ?? displayValue;
  const selectedText = selectedItem?.props.textValue ?? getNodeText(selectedLabel);
  const portalContainer = triggerNode?.closest("dialog, [role='dialog']") ?? undefined;
  const matchesSearch = (text: string) => {
    return Boolean(remoteSearch) || text.toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase());
  };
  const activeValue = items.some(item => item.props.value === highlightedValue) ? highlightedValue : undefined;
  const visibleItems = items.filter((item) => matchesSearch(item.props.textValue ?? getNodeText(item.props.children)));
  const itemModels = visibleItems.map((item) => ({ disabled: item.props.disabled, value: item.props.value }));
  const emptyStatus = remoteSearch?.status ?? searchEmptyMessage;

  const setTriggerRef = (node: HTMLButtonElement | null) => {
    triggerRef.current = node;
    setTriggerNode(node);
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) setSearchQuery("");
    remoteSearch?.onOpenChange(nextOpen);
  }

  const choose = (nextValue: string) => {
    const item = items.find((candidate) => candidate.props.value === nextValue);
    if (!item || item.props.disabled) return;
    if (value === undefined) setInternalValue(nextValue);
    setRequiredInvalid(false);
    onValueChange?.(nextValue);
    changeOpen(false);
  };

  React.useEffect(() => {
    const form = triggerRef.current?.closest("form");
    if (!form || value !== undefined) return;
    const reset = () => {
      setInternalValue(defaultValue);
      setRequiredInvalid(false);
      setOpen(false);
    };
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [defaultValue, value]);

  React.useEffect(() => () => {
    if (typeaheadTimerRef.current) clearTimeout(typeaheadTimerRef.current);
  }, []);

  function highlight(direction: "first" | "last" | "next" | "previous") {
    const nextValue = getNextSelectValue(itemModels, highlightedValue ?? selectedValue, direction);
    if (nextValue !== undefined) setHighlightedValue(nextValue);
  }

  function openWith(direction: "first" | "last") {
    const selectedIsEnabled = items.some((item) => item.props.value === selectedValue && !item.props.disabled);
    setHighlightedValue(selectedIsEnabled ? selectedValue : getNextSelectValue(itemModels, undefined, direction));
    changeOpen(true);
  }

  function typeahead(key: string) {
    const search = `${typeaheadRef.current}${key}`.toLocaleLowerCase();
    typeaheadRef.current = search;
    if (typeaheadTimerRef.current) clearTimeout(typeaheadTimerRef.current);
    typeaheadTimerRef.current = setTimeout(() => { typeaheadRef.current = ""; }, 700);
    const match = items.find((item) => !item.props.disabled && (item.props.textValue ?? getNodeText(item.props.children)).toLocaleLowerCase().startsWith(search));
    if (match) {
      setHighlightedValue(match.props.value);
      if (!open) changeOpen(true);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === "Tab") {
      changeOpen(false);
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      changeOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) openWith(event.key === "ArrowDown" ? "first" : "last");
      else highlight(event.key === "ArrowDown" ? "next" : "previous");
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      if (!open) openWith(event.key === "Home" ? "first" : "last");
      else highlight(event.key === "Home" ? "first" : "last");
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) openWith("first");
      else if (activeValue !== undefined) choose(activeValue);
      return;
    }
    if (!remoteSearch && event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) typeahead(event.key);
  }

  const contextValue: SelectContextValue = {
    getItemId: (itemValue) => `${listboxId}-option-${items.findIndex((item) => item.props.value === itemValue)}`,
    highlightedValue,
    onHighlight: setHighlightedValue,
    onSelect: choose,
    selectedValue,
    matchesSearch,
  };

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      highlight(event.key === "ArrowDown" ? "next" : "previous");
    } else if (event.key === "Enter" && (activeValue !== undefined || remoteSearch)) {
      event.preventDefault();
      if (activeValue !== undefined) choose(activeValue);
    } else if (event.key === "Escape") {
      event.preventDefault();
      changeOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  return <SelectContext.Provider value={contextValue}>
    <PopoverPrimitive.Root modal={false} open={open} onOpenChange={(nextOpen) => {
      changeOpen(nextOpen);
      if (nextOpen) {
        const selectedIsEnabled = items.some((item) => item.props.value === selectedValue && !item.props.disabled);
        setHighlightedValue(selectedIsEnabled ? selectedValue : getNextSelectValue(itemModels, undefined, "first"));
      }
    }}>
      <Tooltip content={open ? undefined : selectedText || undefined} onlyWhenTruncated="[data-select-label]"><PopoverPrimitive.Trigger asChild>
        <button
          ref={setTriggerRef}
          type="button"
          {...triggerProps}
          role="combobox"
          data-ui-select={size}
          aria-activedescendant={open && activeValue !== undefined ? contextValue.getItemId(activeValue) : undefined}
          aria-autocomplete="none"
          aria-controls={listboxId}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-invalid={ariaInvalid || requiredInvalid || undefined}
          aria-required={required || undefined}
          className={cn(
            "ui-form-control group grid min-w-0 items-center overflow-hidden rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] text-left text-sm text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-surface-subtle)] disabled:cursor-not-allowed disabled:bg-[var(--ui-surface-muted)] disabled:opacity-60 aria-invalid:border-[var(--ui-danger-border)] data-[placeholder]:text-[var(--ui-text-muted)] data-[state=open]:bg-[var(--ui-surface-subtle)]",
            endAdornment ? "grid-cols-[minmax(0,1fr)_minmax(0,auto)_2.5rem]" : "grid-cols-[minmax(0,1fr)_2.5rem]",
            size === "compact" ? "h-8 text-xs" : "h-11",
            width === "content" ? contentMinWidth === "natural" ? "w-fit max-w-[calc(100vw-2rem)]" : "w-fit min-w-32 max-w-[calc(100vw-2rem)]" : "w-full",
            variant === "secondary" && cn(buttonVariants({ variant: "outline", size: "compact" }), "grid cursor-pointer", endAdornment ? "grid-cols-[minmax(0,1fr)_minmax(0,auto)_auto]" : "grid-cols-[minmax(0,1fr)_auto]"),
            className,
          )}
          disabled={disabled}
          data-placeholder={selectedLabel != null ? undefined : ""}
          onClick={(event) => {
            onClick?.(event);
          }}
          onKeyDown={handleKeyDown}
        >
          <span className={cn("grid min-w-0", variant === "secondary" ? "" : "pl-3 pr-2")}>
            <span data-select-label className="col-start-1 row-start-1 min-w-0 truncate">{selectedLabel ?? placeholder}</span>
            {width === "content" ? <span aria-hidden="true" className="invisible col-start-1 row-start-1 grid max-w-64">
              {items.map((item) => <span key={item.props.value} className="col-start-1 row-start-1 whitespace-nowrap">{item.props.textValue ?? getNodeText(item.props.children)}</span>)}
            </span> : null}
          </span>
          {endAdornment ? <span className="min-w-0 truncate whitespace-nowrap px-1 text-right text-xs text-[var(--ui-text-muted)]" aria-live="polite">{endAdornment}</span> : null}
          <span className={cn("flex shrink-0 items-center justify-center text-[var(--ui-text-muted)]", variant === "secondary" ? "" : cn("w-10 border-l border-[var(--ui-border-subtle)]", size === "compact" ? "h-6" : "h-7"))}>
            <ChevronDown aria-hidden="true" className="size-4 transition-transform duration-200 group-data-[state=open]:rotate-180" />
          </span>
        </button>
      </PopoverPrimitive.Trigger></Tooltip>
      <PopoverPrimitive.Portal container={portalContainer}>
        <PopoverPrimitive.Content
          data-select-menu={size}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn("z-[70] box-border flex max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-[var(--ui-shadow-popover)]", popoverClassName)}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (searchPlaceholder) requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (document.activeElement === document.body) triggerRef.current?.focus({ preventScroll: true });
          }}
        >
          {searchPlaceholder ? <div className="relative shrink-0 border-b border-[var(--ui-border-subtle)] p-2">
            <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-muted)]" />
            <input
              ref={searchRef}
              role="combobox"
              aria-activedescendant={activeValue !== undefined ? contextValue.getItemId(activeValue) : undefined}
              aria-autocomplete="list"
              aria-controls={listboxId}
              aria-expanded="true"
              aria-label={searchPlaceholder}
              autoComplete="off"
              className="ui-form-control h-9 w-full rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] pl-9 pr-3 text-sm text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)]"
              placeholder={searchPlaceholder}
              maxLength={remoteSearch?.maxLength}
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setHighlightedValue(undefined);
                remoteSearch?.onQueryChange(event.target.value);
              }}
              onKeyDown={handleSearchKeyDown}
            />
          </div> : null}
          <div
            id={listboxId}
            role="listbox"
            aria-required={required || undefined}
            className="min-h-0 max-h-80 overflow-y-auto overscroll-contain p-1"
          >
            {children}
            {searchPlaceholder && !visibleItems.length && emptyStatus ? <p role="status" className="px-3 py-4 text-sm text-[var(--ui-text-muted)]">{emptyStatus}</p> : null}
          </div>
          {remoteSearch?.footer}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
      {name ? <select
        aria-hidden="true"
        className="pointer-events-none absolute size-px overflow-hidden whitespace-nowrap opacity-0"
        disabled={disabled}
        name={name}
        required={required}
        tabIndex={-1}
        value={selectedValue ?? ""}
        onChange={(event) => choose(event.target.value)}
        onInvalid={(event) => {
          event.preventDefault();
          setRequiredInvalid(true);
          triggerRef.current?.focus({ preventScroll: true });
        }}
      >
        <option value="" />
        {items.map((item) => <option key={item.props.value} value={item.props.value} disabled={item.props.disabled}>{item.props.textValue ?? getNodeText(item.props.children)}</option>)}
      </select> : null}
    </PopoverPrimitive.Root>
  </SelectContext.Provider>;
});
Select.displayName = "Select";

const SelectItem = React.forwardRef<HTMLDivElement, SelectItemProps>(function SelectItem({ children, className, disabled, endAdornment, onClick, onPointerMove, textValue, value, ...props }, ref) {
  const context = React.useContext(SelectContext);
  if (!context || !context.matchesSearch(textValue ?? getNodeText(children))) return null;
  const isSelected = context.selectedValue === value;
  const isHighlighted = context.highlightedValue === value;
  return <div
    ref={ref}
    id={context.getItemId(value)}
    role="option"
    aria-disabled={disabled || undefined}
    aria-selected={isSelected}
    data-highlighted={isHighlighted ? "" : undefined}
    data-state={isSelected ? "checked" : "unchecked"}
    className={cn(
      "grid min-h-9 w-full min-w-0 cursor-default select-none grid-cols-[1rem_minmax(0,1fr)] items-center gap-2 rounded-[calc(var(--ui-radius-control)-0.125rem)] py-2 pl-2 pr-3 text-sm leading-5 text-[var(--ui-text-secondary)] outline-none aria-disabled:pointer-events-none aria-disabled:opacity-45 data-[highlighted]:bg-[var(--ui-surface-muted)] data-[highlighted]:text-[var(--ui-text)] data-[state=checked]:font-medium data-[state=checked]:text-[var(--ui-text)]",
      className,
    )}
    onPointerMove={(event) => {
      onPointerMove?.(event);
      if (!event.defaultPrevented && !disabled) context.onHighlight(value);
    }}
    onClick={(event) => {
      onClick?.(event);
      if (!event.defaultPrevented && !disabled) context.onSelect(value);
    }}
    {...props}
  >
    <span className="flex size-4 items-center justify-center text-[var(--ui-text)]">{isSelected ? <Check aria-hidden="true" className="size-3.5" /> : null}</span>
    <span className="min-w-0 overflow-hidden text-ellipsis whitespace-normal break-normal [overflow-wrap:normal] sm:whitespace-nowrap">{endAdornment ? <span className="flex min-w-0 items-center gap-2"><span className="min-w-0 truncate">{children}</span><span className="ml-auto min-w-0 truncate whitespace-nowrap text-right text-xs font-normal text-[var(--ui-text-muted)]">{endAdornment}</span></span> : children}</span>
  </div>;
});
SelectItem.displayName = "SelectItem";

function SelectGroup({ children, label }: { children: React.ReactNode; label: string }) {
  const context = React.useContext(SelectContext);
  const labelId = React.useId();
  if (!context || !collectSelectItems(children).some((item) => context.matchesSearch(item.props.textValue ?? getNodeText(item.props.children)))) return null;
  return <div role="group" aria-labelledby={labelId} className="border-t border-[var(--ui-border-subtle)] py-1 first:border-t-0">
    <div id={labelId} className="px-2 pb-1 pt-1.5 text-xs font-medium text-[var(--ui-text-muted)]">{label}</div>
    {children}
  </div>;
}

export { Select, SelectGroup, SelectItem };
