import * as React from "react";

import { cn } from "@/lib/utils";
import "./stacked-table.css";

const StackOnMobileContext = React.createContext(false);

const Table = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"table"> & { stackOnMobile?: boolean }
>(function Table({ className, stackOnMobile = false, ...props }, ref) {
  return (
    <StackOnMobileContext.Provider value={stackOnMobile}>
      <div
        ref={ref}
        data-slot="table-container"
        className="relative w-full overflow-x-auto"
      >
        <table
          data-slot="table"
          data-stack-on-mobile={stackOnMobile || undefined}
          role={stackOnMobile ? "table" : undefined}
          className={cn("w-full caption-bottom text-sm", className)}
          {...props}
        />
      </div>
    </StackOnMobileContext.Provider>
  );
});

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  const stacked = React.useContext(StackOnMobileContext);
  return (
    <thead
      data-slot="table-header"
      role={stacked ? "rowgroup" : undefined}
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  const stacked = React.useContext(StackOnMobileContext);
  return (
    <tbody
      data-slot="table-body"
      role={stacked ? "rowgroup" : undefined}
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-muted/50 border-t font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  const stacked = React.useContext(StackOnMobileContext);
  return (
    <tr
      data-slot="table-row"
      role={stacked ? "row" : undefined}
      className={cn(
        "hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "text-foreground h-10 px-2 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({
  children,
  className,
  mobileLabel,
  ...props
}: React.ComponentProps<"td"> & { mobileLabel?: React.ReactNode }) {
  const stacked = React.useContext(StackOnMobileContext);
  return (
    <td
      data-slot="table-cell"
      role={stacked ? "cell" : undefined}
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    >
      {stacked ? (
        <>
          {mobileLabel ? (
            <span className="stacked-table-label">{mobileLabel}</span>
          ) : null}
          <div className="stacked-table-value">{children}</div>
        </>
      ) : (
        children
      )}
    </td>
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("text-muted-foreground mt-4 text-sm", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
};
