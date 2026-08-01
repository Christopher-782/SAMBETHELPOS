"use strict";

const { apiError } = require("./supabaseData");

function lagosDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw apiError("Invalid reporting date.");
  return date;
}

function isoDate(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function startOfDay(dateText) {
  return new Date(`${dateText}T00:00:00+01:00`);
}

function endExclusive(dateText) {
  const date = startOfDay(dateText);
  date.setDate(date.getDate() + 1);
  return date;
}

function weekBounds(value) {
  const match = String(value || "").match(/^(\d{4})-W(\d{2})$/);
  if (!match) throw apiError("Week must use YYYY-Www format.");
  const year = Number(match[1]);
  const week = Number(match[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - day + 1 + (week - 1) * 7);
  const from = isoDate(monday);
  const toDate = new Date(monday);
  toDate.setUTCDate(toDate.getUTCDate() + 6);
  return { from, to: isoDate(toDate), label: `Week ${week}, ${year}` };
}

function resolvePeriod(query = {}) {
  const period = String(query.period || "month").toLowerCase();
  const now = new Date();
  let from;
  let to;
  let label;

  if (period === "day") {
    from = to = String(query.day || isoDate(now));
    label = from;
  } else if (period === "week") {
    const bounds = weekBounds(query.week);
    ({ from, to, label } = bounds);
  } else if (period === "month") {
    const month = String(query.month || isoDate(now).slice(0, 7));
    if (!/^\d{4}-\d{2}$/.test(month)) throw apiError("Month must use YYYY-MM format.");
    const [year, monthNumber] = month.split("-").map(Number);
    from = `${month}-01`;
    const last = new Date(Date.UTC(year, monthNumber, 0));
    to = isoDate(last);
    label = new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric", timeZone: "UTC" }).format(last);
  } else if (period === "year") {
    const year = Number(query.year || now.getFullYear());
    if (!Number.isInteger(year) || year < 2000 || year > 2200) throw apiError("Year is invalid.");
    from = `${year}-01-01`;
    to = `${year}-12-31`;
    label = String(year);
  } else if (period === "custom") {
    from = String(query.dateFrom || "");
    to = String(query.dateTo || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw apiError("Custom start and end dates are required.");
    }
    if (startOfDay(to) < startOfDay(from)) throw apiError("End date cannot be before start date.");
    label = `${from} to ${to}`;
  } else {
    throw apiError("Period must be day, week, month, year or custom.");
  }

  return {
    type: period,
    label,
    dateFrom: from,
    dateTo: to,
    from: startOfDay(from).toISOString(),
    toExclusive: endExclusive(to).toISOString(),
  };
}

function previousPeriod(period) {
  const start = startOfDay(period.dateFrom);
  const end = startOfDay(period.dateTo);
  const days = Math.round((end - start) / 86400000) + 1;
  const previousEnd = new Date(start);
  previousEnd.setDate(previousEnd.getDate() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setDate(previousStart.getDate() - days + 1);
  const from = isoDate(previousStart);
  const to = isoDate(previousEnd);
  return {
    type: period.type,
    label: `${from} to ${to}`,
    dateFrom: from,
    dateTo: to,
    from: startOfDay(from).toISOString(),
    toExclusive: endExclusive(to).toISOString(),
  };
}

module.exports = { resolvePeriod, previousPeriod, isoDate };
