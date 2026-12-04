"use client";

import Link from "next/link";
import { useState } from "react";

export interface CustomerListRow {
  id: string;
  name: string;
  address: { street?: string; suburb?: string; state?: string; postcode?: string } | null;
  operating_hours: string | null;
}

function addressLine(c: CustomerListRow) {
  const a = c.address;
  return a ? [a.street, a.suburb, a.state, a.postcode].filter(Boolean).join(", ") : "";
}

// Customer list with a search box (name, suburb, street or postcode).
export function CustomerTable({ customers, emptyText }: { customers: CustomerListRow[]; emptyText: string }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q
    ? customers.filter((c) => `${c.name} ${addressLine(c)}`.toLowerCase().includes(q))
    : customers;

  return (
    <div className="flex flex-col gap-3">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search customers"
        aria-label="Search customers"
        className="border border-border rounded px-2 py-1 bg-panel text-sm max-w-xs"
      />
      <table className="text-sm w-full">
        <thead>
          <tr className="text-left text-text-muted">
            <th className="font-normal pr-4">Name</th>
            <th className="font-normal pr-4">Address</th>
            <th className="font-normal pr-4">Operating hours</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => (
            <tr key={c.id} className="border-t border-border">
              <td className="py-2 pr-4">{c.name}</td>
              <td className="py-2 pr-4 text-text-secondary">{addressLine(c) || "—"}</td>
              <td className="py-2 pr-4 text-text-secondary">{c.operating_hours ?? "—"}</td>
              <td className="py-2">
                <Link href={`/customers/${c.id}`} className="text-xs text-text-secondary">
                  Edit
                </Link>
              </td>
            </tr>
          ))}
          {shown.length === 0 && (
            <tr>
              <td colSpan={4} className="py-2 text-text-secondary">
                {customers.length === 0 ? emptyText : `No customers match "${query.trim()}".`}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
