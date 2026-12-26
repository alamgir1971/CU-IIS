// Problems the person can fix. The message is shown to them on the page they came from.
class UserError extends Error {}

function text(body, key, { label = key, max = 255, required = false, pattern } = {}) {
  const value = typeof body[key] === 'string' ? body[key].trim() : '';
  if (!value) {
    if (required) throw new UserError(`${label} is required.`);
    return null;
  }
  if (value.length > max) throw new UserError(`${label} is too long (at most ${max} characters).`);
  if (pattern && !pattern.test(value)) throw new UserError(`${label} is not in the right format.`);
  return value;
}

function number(body, key, { label = key, min = 0, max = 1e6, required = true, integer = false } = {}) {
  const raw = typeof body[key] === 'string' ? body[key].trim() : '';
  if (!raw) {
    if (required) throw new UserError(`${label} is required.`);
    return null;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new UserError(`${label} must be a ${integer ? 'whole ' : ''}number from ${min} to ${max}.`);
  }
  return value;
}

function date(body, key, options = {}) {
  const value = text(body, key, { ...options, pattern: /^\d{4}-\d{2}-\d{2}$/ });
  if (value) {
    const d = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw new UserError(`${options.label || key} is not a real date.`);
  }
  return value;
}

function choice(body, key, allowed, label = key) {
  if (!allowed.includes(body[key])) throw new UserError(`Choose a valid ${label}.`);
  return body[key];
}

// Checkbox groups arrive as nothing, a string or an array.
const ids = (value) => [].concat(value || []).map(Number).filter(Number.isInteger);

module.exports = { UserError, text, number, date, choice, ids };
