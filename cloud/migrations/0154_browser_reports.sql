-- What a browser refused on a page of Purser Cloud, counted (26 Dec 2026, cloud/src/browserReports.ts): the day, the rule of
-- the content security policy and how often. No page, no address, no person. For a database made before; 0001_init.sql has the same.
CREATE TABLE IF NOT EXISTS browser_reports (day TEXT NOT NULL, rule TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), PRIMARY KEY (day, rule));
