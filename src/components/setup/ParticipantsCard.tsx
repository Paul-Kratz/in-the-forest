"use client";

import { getPegColorHex, getPegColorLabel } from "@/clubs";
import {
  getRegisteredParticipantDisplayName,
  MAX_GUEST_NAME_LENGTH,
  normalizeParticipantName,
} from "@/lib/participantDisplay";
import type { IUser } from "@/models";
import { Button } from "@radix-ui/themes";
import { Plus, Search, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ScorebookSelect } from "@/components/shared/ScorebookSelect";

export type SetupArcher = Pick<IUser, "id" | "name" | "email" | "userNumber">;

type ParticipantDetails = {
  id: string;
  name: string;
  isGuest: boolean;
};

export type SetupParticipant = ParticipantDetails & {
  pegColor: string;
};

type ParticipantsCardProps = {
  currentUserId: string;
  disabled?: boolean;
  onAddParticipant: (participant: ParticipantDetails) => void;
  onUpdateParticipantPegColor: (
    participantId: string,
    pegColor: string,
  ) => void;
  onRemoveParticipant: (participantId: string) => void;
  participants: SetupParticipant[];
  users: SetupArcher[];
  companions: SetupArcher[];
  pegColors: string[];
};

export function ParticipantsCard({
  currentUserId,
  disabled = false,
  onAddParticipant,
  onUpdateParticipantPegColor,
  onRemoveParticipant,
  participants,
  users,
  companions,
  pegColors,
}: ParticipantsCardProps) {
  const [archerQuery, setArcherQuery] = useState("");
  const trimmedQuery = archerQuery.trim();
  const normalizedQuery = normalizeParticipantName(archerQuery);
  const selectedIds = new Set(participants.map((participant) => participant.id));
  const availableUsers = users.filter((user) => !selectedIds.has(user.id));
  const availableCompanions = companions.flatMap((companion) => {
    const user = availableUsers.find((user) => user.id === companion.id);
    return user ? [{ companion, user }] : [];
  });
  const searchableUsers = normalizedQuery
    ? availableUsers.map((user) => {
        const name = getRegisteredParticipantDisplayName(user, false);
        return { user, name, normalizedName: normalizeParticipantName(name) };
      })
    : [];
  const numberQuery = normalizedQuery.match(/^#?(\d+)$/)?.[1];
  const numberMatch = numberQuery
    ? users.find((user) => user.userNumber === Number(numberQuery))
    : undefined;
  const availableNumberMatch = searchableUsers.find(
    ({ user }) => user === numberMatch,
  );
  const nameMatch = searchableUsers.find(
    ({ normalizedName }) => normalizedName === normalizedQuery,
  );
  const exactMatch = normalizedQuery.startsWith("#")
    ? availableNumberMatch ?? nameMatch
    : nameMatch ?? availableNumberMatch;
  const matchingUsers = searchableUsers
    .filter(({ user, normalizedName }) =>
      user.id !== exactMatch?.user.id &&
      (normalizedName.includes(normalizedQuery) ||
        (numberQuery &&
          user.userNumber?.toString().padStart(3, "0").includes(numberQuery))),
    )
    .slice(0, exactMatch ? 3 : 4);
  if (exactMatch) matchingUsers.unshift(exactMatch);

  const guestNameTooLong =
    !exactMatch && trimmedQuery.length > MAX_GUEST_NAME_LENGTH;
  const canAddGuest =
    trimmedQuery.length > 0 &&
    !guestNameTooLong &&
    !exactMatch &&
    !numberMatch &&
    !participants.some(
      ({ name }) => normalizeParticipantName(name) === normalizedQuery,
    );
  const hasSuggestions = matchingUsers.length > 0 || canAddGuest;

  const addParticipant = (participant: ParticipantDetails) => {
    onAddParticipant(participant);
    setArcherQuery("");
  };

  const addRegisteredParticipant = (user: SetupArcher) => {
    addParticipant({
      id: user.id,
      name: getRegisteredParticipantDisplayName(user, false),
      isGuest: false,
    });
  };

  const addGuestParticipant = () => {
    addParticipant({
      id: `guest:${normalizedQuery}`,
      name: trimmedQuery,
      isGuest: true,
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;

    if (exactMatch) {
      addRegisteredParticipant(exactMatch.user);
    } else if (canAddGuest) {
      addGuestParticipant();
    }
  };

  return (
    <section
      aria-labelledby="archers-heading"
      className="rounded border border-border p-4 shadow sm:p-5"
    >
      <div className="mb-4 flex items-baseline gap-2">
        <h2 id="archers-heading" className="text-base font-semibold">
          Archers
        </h2>
        <span className="text-sm tabular-nums text-muted-foreground">
          ({participants.length})
        </span>
      </div>

      <form data-keyboard-focus className="space-y-2" onSubmit={handleSubmit}>
        <label htmlFor="archer-search" className="sr-only">
          Add archer by name
        </label>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              id="archer-search"
              className="min-h-12 w-full rounded-md border border-input bg-card py-2 pl-9 pr-3 text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
              disabled={disabled}
              onChange={(event) => setArcherQuery(event.target.value)}
              placeholder="Archer name"
              autoComplete="off"
              aria-invalid={guestNameTooLong}
              aria-describedby={
                guestNameTooLong ? "archer-search-help" : undefined
              }
              value={archerQuery}
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            size="3"
            disabled={disabled || (!exactMatch && !canAddGuest)}
            className="min-h-12! shrink-0! px-3!"
            aria-label="Add archer"
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
            Add
          </Button>
        </div>
        {guestNameTooLong && (
          <p
            id="archer-search-help"
            role="alert"
            className="text-sm text-red-800"
          >
            Guest names must be {MAX_GUEST_NAME_LENGTH} characters or fewer.
          </p>
        )}

        {trimmedQuery && hasSuggestions && (
          <div className="divide-y divide-border rounded-md border border-input bg-card">
            {matchingUsers.map(({ user, name }) => (
              <button
                key={user.id}
                type="button"
                disabled={disabled}
                className="flex min-h-12 w-full items-center justify-between gap-3 rounded-sm px-3 py-3 text-left hover:bg-background focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => addRegisteredParticipant(user)}
              >
                <span className="min-w-0 wrap-anywhere font-medium">
                  {name}
                </span>
                <span className="shrink-0 text-sm text-muted-foreground">
                  #{String(user.userNumber).padStart(3, "0")}
                </span>
              </button>
            ))}
            {canAddGuest && (
              <button
                type="button"
                disabled={disabled}
                className="min-h-12 w-full rounded-sm px-3 py-3 text-left wrap-anywhere hover:bg-background focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
                onClick={addGuestParticipant}
              >
                Add guest &quot;{trimmedQuery}&quot;
              </button>
            )}
          </div>
        )}
      </form>

      {!normalizedQuery && availableCompanions.length > 0 && (
        <div
          role="group"
          aria-label="Frequent companions"
          className="mt-2 flex gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:thin]"
        >
          {availableCompanions.map(({ companion, user }) => {
            const name = getRegisteredParticipantDisplayName(companion, false);
            const firstName = companion.name?.trim().split(/\s+/)[0] || name;

            return (
              <button
                key={companion.id}
                type="button"
                aria-label={`Add ${name}`}
                title={name}
                disabled={disabled}
                onClick={() => addRegisteredParticipant(user)}
                className="group flex min-h-11 shrink-0 cursor-pointer items-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span
                  aria-hidden="true"
                  className="flex items-center gap-1.5 rounded-full border border-primary/15 bg-primary/8 py-1 pr-2 pl-2 text-primary group-hover:bg-primary/15 group-active:bg-primary/20"
                >
                  <span className="max-w-32 truncate text-sm font-medium">
                    {firstName}
                  </span>
                  <Plus className="size-3.5" strokeWidth={2.5} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {participants.length > 0 && (
        <div className="mt-4 mb-1 grid grid-cols-[minmax(0,1fr)_4rem] items-center gap-3">
          <h3 className="text-sm font-medium text-muted-foreground">Name</h3>
          <h3 className="w-16 text-center text-sm font-medium text-muted-foreground">
            Peg
          </h3>
        </div>
      )}
      <ul className="divide-y divide-border">
        {participants.map((participant) => {
          const isCurrentUser =
            !participant.isGuest && participant.id === currentUserId;
          const { name } = participant;

          return (
            <li
              key={participant.id}
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3"
            >
              <div className="flex min-w-0 items-center gap-1">
                <div className="min-w-0 flex-1">
                  <p className="wrap-anywhere font-medium">
                    {name}
                    {isCurrentUser && (
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        (you)
                      </span>
                    )}
                  </p>
                  {participant.isGuest && (
                    <p className="text-sm text-muted-foreground">Guest</p>
                  )}
                </div>
                {!isCurrentUser && (
                  <button
                    type="button"
                    onClick={() => onRemoveParticipant(participant.id)}
                    aria-label={`Remove ${name}`}
                    disabled={disabled}
                    className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-card hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 aria-hidden="true" className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center justify-end">
                <ScorebookSelect
                  label={`Peg for ${name}`}
                  value={participant.pegColor}
                  disabled={disabled}
                  onValueChange={(pegColor) =>
                    onUpdateParticipantPegColor(participant.id, pegColor)
                  }
                  options={pegColors.map((pegColor) => ({
                    value: pegColor,
                    label: `${getPegColorLabel(pegColor)} peg`,
                    color: getPegColorHex(pegColor),
                  }))}
                  colorOnly
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
