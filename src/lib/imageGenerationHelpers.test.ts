import { describe, expect, it } from "vitest";

function parseAdminEmails(raw?: string): string[] {
  return (raw || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

describe("parseAdminEmails", () => {
  it("нормализует список email и убирает лишние пробелы", () => {
    expect(parseAdminEmails(" Admin@Example.com , user@test.ru, ")).toEqual([
      "admin@example.com",
      "user@test.ru",
    ]);
  });

  it("возвращает пустой массив при пустой строке", () => {
    expect(parseAdminEmails("")).toEqual([]);
    expect(parseAdminEmails(undefined)).toEqual([]);
  });
});
