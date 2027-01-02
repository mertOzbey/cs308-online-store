/** Guest cart persistence for SCRUM-82 / SCRUM-83. */
export const GUEST_CART_STORAGE_KEY = 'sulina.guestCart';

function isUsablePrice(price) {
  // Cached catalog data can be stale or corrupted. Refuse values which cannot
  // safely enter checkout's exact decimal calculation; the API still sets prices.
  if (typeof price !== 'string' && typeof price !== 'number') return false;
  const text = String(price);
  return /^\d{1,10}(?:\.\d{1,2})?$/.test(text) && /[1-9]/.test(text);
}

function isValidCartItem(entry) {
  return entry
    && typeof entry === 'object'
    && entry.product
    && typeof entry.product === 'object'
    && Number.isSafeInteger(entry.product.id)
    && entry.product.id > 0 && entry.product.id <= 2147483647
    && typeof entry.product.name === 'string'
    && entry.product.name.trim().length > 0
    && isUsablePrice(entry.product.price)
    && Number.isSafeInteger(entry.quantity)
    && entry.quantity >= 1;
}

function loadCart(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidCartItem);
  } catch {
    return [];
  }
}

function saveCart(key, items) {
  try {
    if (!Array.isArray(items) || items.length === 0) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore quota / private-mode failures; in-memory cart still works.
  }
}

export const loadGuestCart = () => loadCart(GUEST_CART_STORAGE_KEY);
export const saveGuestCart = items => saveCart(GUEST_CART_STORAGE_KEY, items);
export const loadAccountCart = customerId => loadCart(`sulina.accountCart.${customerId}`);
export const saveAccountCart = (customerId, items) => saveCart(`sulina.accountCart.${customerId}`, items);
