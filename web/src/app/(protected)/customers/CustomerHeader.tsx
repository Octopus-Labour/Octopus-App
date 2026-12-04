"use client";

import { useState } from "react";
import { STATES, isStateCode } from "@/lib/constants";
import { updateCustomer } from "./actions";

interface Address {
  street?: string;
  suburb?: string;
  state?: string;
  postcode?: string;
}

export interface CustomerContactValues {
  accountsEmail: string | null;
  abn: string | null;
  dcManagerPhone: string | null;
  dcManagerEmail: string | null;
}

const ABN_PATTERN = /^\s*(\d\s*){11}$/;

// "12345678901" -> "12 345 678 901" (the usual way an ABN is written)
function formatAbn(abn: string) {
  const d = abn.replace(/\s/g, "");
  return d.length === 11 ? `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}` : abn;
}

export function CustomerHeader({
  id,
  name,
  address,
  operatingHours,
  contacts,
}: {
  id: string;
  name: string;
  address: Address | null;
  operatingHours: string | null;
  contacts: CustomerContactValues;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameValue, setNameValue] = useState(name);
  const [street, setStreet] = useState(address?.street ?? "");
  const [suburb, setSuburb] = useState(address?.suburb ?? "");
  const [state, setState] = useState(address?.state ?? "");
  const [postcode, setPostcode] = useState(address?.postcode ?? "");
  const [hours, setHours] = useState(operatingHours ?? "");
  const [accountsEmail, setAccountsEmail] = useState(contacts.accountsEmail ?? "");
  const [abn, setAbn] = useState(contacts.abn ? formatAbn(contacts.abn) : "");
  const [dcManagerPhone, setDcManagerPhone] = useState(contacts.dcManagerPhone ?? "");
  const [dcManagerEmail, setDcManagerEmail] = useState(contacts.dcManagerEmail ?? "");

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!isStateCode(state)) {
      setError("Choose the state this customer is in.");
      return;
    }
    if (abn.trim() && !ABN_PATTERN.test(abn)) {
      setError("ABN must be 11 digits.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await updateCustomer(id, {
        name: nameValue,
        address: { street, suburb, state, postcode },
        operatingHours: hours || null,
        accountsEmail,
        abn,
        dcManagerPhone,
        dcManagerEmail,
      });
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save customer.");
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setNameValue(name);
    setStreet(address?.street ?? "");
    setSuburb(address?.suburb ?? "");
    setState(address?.state ?? "");
    setPostcode(address?.postcode ?? "");
    setHours(operatingHours ?? "");
    setAccountsEmail(contacts.accountsEmail ?? "");
    setAbn(contacts.abn ? formatAbn(contacts.abn) : "");
    setDcManagerPhone(contacts.dcManagerPhone ?? "");
    setDcManagerEmail(contacts.dcManagerEmail ?? "");
    setError(null);
    setEditing(false);
  }

  if (!editing) {
    const addressLine = address
      ? [address.street, address.suburb, address.state, address.postcode].filter(Boolean).join(", ")
      : null;

    const contactRows: [string, React.ReactNode][] = [
      ["Company ABN", contacts.abn ? formatAbn(contacts.abn) : null],
      [
        "Accounts email",
        contacts.accountsEmail ? (
          <a href={`mailto:${contacts.accountsEmail}`} className="underline">
            {contacts.accountsEmail}
          </a>
        ) : null,
      ],
      [
        "DC Manager phone",
        contacts.dcManagerPhone ? (
          <a href={`tel:${contacts.dcManagerPhone.replace(/\s/g, "")}`} className="underline">
            {contacts.dcManagerPhone}
          </a>
        ) : null,
      ],
      [
        "DC Manager email",
        contacts.dcManagerEmail ? (
          <a href={`mailto:${contacts.dcManagerEmail}`} className="underline">
            {contacts.dcManagerEmail}
          </a>
        ) : null,
      ],
    ];

    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-semibold">{name}</h3>
            {addressLine && <p className="text-sm text-text-secondary">{addressLine}</p>}
            {operatingHours && <p className="text-sm text-text-secondary">{operatingHours}</p>}
          </div>
          <button type="button" onClick={() => setEditing(true)} className="text-xs text-text-secondary">
            Edit
          </button>
        </div>

        <div className="border border-border rounded p-4">
          <h4 className="text-sm font-medium mb-2">Billing &amp; contacts</h4>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
            {contactRows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-text-muted">{label}</dt>
                <dd>{value ?? <span className="text-text-muted">—</span>}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    );
  }

  const inputClass = "border border-border rounded px-2 py-1 bg-panel";

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-2 text-sm">
      <input
        value={nameValue}
        onChange={(e) => setNameValue(e.target.value)}
        placeholder="Name"
        required
        className={inputClass}
      />
      <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Street" className={inputClass} />
      <div className="flex gap-2">
        <input
          value={suburb}
          onChange={(e) => setSuburb(e.target.value)}
          placeholder="Suburb"
          className={`${inputClass} flex-1`}
        />
        <select value={state} onChange={(e) => setState(e.target.value)} required className={inputClass}>
          <option value="">State</option>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <input
          value={postcode}
          onChange={(e) => setPostcode(e.target.value)}
          placeholder="Postcode"
          className={`${inputClass} w-24`}
        />
      </div>
      <input
        value={hours}
        onChange={(e) => setHours(e.target.value)}
        placeholder="Operating hours (e.g. 7am-5pm)"
        className={inputClass}
      />

      <h4 className="font-medium mt-3">Billing &amp; contacts</h4>
      <input
        value={abn}
        onChange={(e) => setAbn(e.target.value)}
        placeholder="Company ABN"
        inputMode="numeric"
        className={inputClass}
      />
      <input
        type="email"
        value={accountsEmail}
        onChange={(e) => setAccountsEmail(e.target.value)}
        placeholder="Accounts email"
        className={inputClass}
      />
      <input
        type="tel"
        value={dcManagerPhone}
        onChange={(e) => setDcManagerPhone(e.target.value)}
        placeholder="DC Manager phone"
        className={inputClass}
      />
      <input
        type="email"
        value={dcManagerEmail}
        onChange={(e) => setDcManagerEmail(e.target.value)}
        placeholder="DC Manager email"
        className={inputClass}
      />

      {error && <p className="text-sm text-danger-text">{error}</p>}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving || !nameValue}
          className="bg-foreground text-bg rounded px-3 py-1.5 self-start"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={handleCancel} className="text-xs text-text-secondary self-start">
          Cancel
        </button>
      </div>
    </form>
  );
}
