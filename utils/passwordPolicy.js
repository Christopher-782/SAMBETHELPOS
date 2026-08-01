"use strict";

function validatePasswordStrength(password) {
  const value = String(password || "");
  const configuredMinimum = Number.parseInt(process.env.MIN_PASSWORD_LENGTH || "6", 10);
  const minimum = Number.isFinite(configuredMinimum)
    ? Math.min(128, Math.max(6, configuredMinimum))
    : 6;
  const errors = [];

  if (value.length < minimum) errors.push(`at least ${minimum} characters`);
  if (!/[a-z]/.test(value)) errors.push("one lowercase letter");
  if (!/[A-Z]/.test(value)) errors.push("one uppercase letter");
  if (!/\d/.test(value)) errors.push("one number");
  if (!/[^A-Za-z0-9]/.test(value)) errors.push("one special character");
  if (/\s/.test(value)) errors.push("no spaces");

  return {
    ok: errors.length === 0,
    errors,
    message: errors.length ? `Password must contain ${errors.join(", ")}.` : "",
  };
}

function requireStrongPassword(password) {
  const result = validatePasswordStrength(password);
  if (!result.ok) {
    const error = new Error(result.message);
    error.status = 400;
    error.code = "WEAK_PASSWORD";
    throw error;
  }
  return String(password);
}

module.exports = { validatePasswordStrength, requireStrongPassword };
