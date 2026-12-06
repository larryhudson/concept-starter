import type { Person } from "./kernel";

/** The people in the demo workspace. With real sign-in these would be users; flows and the dev UI use them. */
export const people: Record<string, Person> = {
  ana: { name: "Ana", role: "Writer" },
  ben: { name: "Ben", role: "Editor" },
  cat: { name: "Cat", role: "Writer" },
};

export const personName = (id: string) => people[id]?.name ?? id;
