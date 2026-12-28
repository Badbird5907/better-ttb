import { describe, expect, it } from "vitest";

import { sanitizeHtml, stripHtml } from "./sanitize";

describe("sanitizeHtml", () => {
  it("keeps allowed markup and removes unsafe tags, attributes, and URLs", () => {
    const sanitized = sanitizeHtml(
      '<p onclick="alert(1)">Hi <strong>there</strong><script>alert(1)</script><a href="javascript:alert(1)">bad</a><a href="https://example.com" onmouseover="x">ok</a></p>',
    );

    expect(sanitized).toContain("<p>");
    expect(sanitized).toContain("<strong>there</strong>");
    expect(sanitized).toContain("<a>bad</a>");
    expect(sanitized).toContain(
      '<a href="https://example.com" target="_blank" rel="noreferrer">ok</a>',
    );
    expect(sanitized).not.toContain("onclick");
    expect(sanitized).not.toContain("onmouseover");
    expect(sanitized).not.toContain("script");
    expect(sanitized).not.toContain("javascript:");
  });
});

describe("stripHtml", () => {
  it("removes tags and decodes common entities for indexing", () => {
    expect(stripHtml("<p>Intro&nbsp;<strong>Text</strong></p>")).toBe(
      "Intro Text",
    );
  });
});

it("resolves only local course paths on the selected calendar", () => {
  const html = '<a href="/course/ece244h1">ECE244</a>';
  expect(sanitizeHtml(html)).toBe("<a>ECE244</a>");
  for (const calendar of ["artsci", "engineering"] as const) {
    expect(sanitizeHtml(html, calendar)).toContain(`https://${calendar}.calendar.utoronto.ca/course/ece244h1`);
    for (const path of ["//example.com", "/course/../admin", "/course/%2F", "/other"]) {
      expect(sanitizeHtml(`<a href="${path}">x</a>`, calendar)).toBe("<a>x</a>");
    }
  }
});
