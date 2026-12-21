import assert from "node:assert/strict";
import { test } from "node:test";
import { experienceDocuments } from "../lib/experienceMedia";

test("joined stories preserve every resolved CMS document and its title and download metadata", () => {
  const documents = [
    { id: "local", title: "Local report", file: { id: 1, url: "/api/documents/file/report.pdf", filename: "report.pdf" } },
    { id: "https", title: "External report", file: { id: 2, url: "https://example.com/report.pdf", filename: "remote.pdf" } },
    { id: "http", file: { id: 3, url: "http://example.com/legacy.pdf" } },
    { id: "unpopulated", file: 4 },
    { id: "missing", file: { id: 5 } },
    { id: "invalid", file: { id: 6, url: "javascript:alert(1)" } },
    { id: "protocol-relative", file: { id: 7, url: "//example.com/report.pdf" } },
  ];
  const experience = { documents } as Parameters<typeof experienceDocuments>[0];
  assert.deepEqual(experienceDocuments(experience), documents.slice(0, 3));
  assert.deepEqual(experienceDocuments(), []);
  assert.deepEqual(experienceDocuments(null), []);
});
