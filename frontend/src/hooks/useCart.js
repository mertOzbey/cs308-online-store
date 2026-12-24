import { useRef, useState } from 'react';
import { validateCart } from '../api/cart.js';
import { toFixedPrice } from '../api/pricing.js';
import { loadGuestCart, saveGuestCart, loadAccountCart, saveAccountCart } from '../utils/cartStorage.js';

function stockMessage(result, items) {
  return result.items.filter((item) => item.reason).map((item) => {
    const name = items.find((entry) => entry.product.id === item.productId)?.product.name ?? 'Product';
    if (item.reason === 'PRODUCT_NOT_FOUND') return `${name} is no longer available.`;
    if (item.availableQuantity === 0) return `${name} is out of stock.`;
    return `${name}: only ${item.availableQuantity} available. Reduce the quantity.`;
  }).join(' ');
}

export function useCart() {
  const [items, renderItems] = useState(() => loadGuestCart());
  const currentItems = useRef(items);
  const owner = useRef(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // The ref also blocks a second event before React renders the disabled controls.
  const pending = useRef(false);
  const revision = useRef(0);

  function setItems(next) {
    const value = typeof next === 'function' ? next(currentItems.current) : next;
    currentItems.current = value;
    if (owner.current === null) saveGuestCart(value);
    else saveAccountCart(owner.current, value);
    renderItems(value);
  }

  function switchAccount(customerId = null) {
    if (owner.current === customerId) return;
    let next = customerId === null ? loadGuestCart() : loadAccountCart(customerId);
    if (customerId !== null && owner.current === null) {
      const merged = new Map(next.map(item => [item.product.id, item]));
      for (const item of currentItems.current) {
        const previous = merged.get(item.product.id);
        const quantity = (previous?.quantity ?? 0) + item.quantity;
        merged.set(item.product.id, { ...item,
          quantity: Number.isSafeInteger(quantity) ? quantity : Number.MAX_SAFE_INTEGER });
      }
      next = [...merged.values()];
      saveGuestCart([]);
    }
    revision.current++;
    pending.current = false;
    setBusy(false);
    setMessage('');
    owner.current = customerId;
    setItems(next);
  }

  async function check(proposedItems, successMessage, save = false, correctionProductId = null) {
    if (pending.current) return false;
    const startedAt = revision.current;
    pending.current = true;
    setBusy(true);
    setMessage('Checking stock…');
    try {
      const result = await validateCart(proposedItems);
      if (startedAt !== revision.current) return false;
      const repriced = proposedItems.map((item) => {
        const line = result.items.find((entry) => entry.productId === item.product.id);
        if (!line?.unitPrice || toFixedPrice(item.product.price) === toFixedPrice(line.unitPrice)) return item;
        const { discount: _removed, ...product } = item.product;
        return { ...item, product: { ...product, price: line.unitPrice } };
      });

      if (!result.valid) {
        // Let users fix one shortage at a time without accepting an invalid target quantity.
        const correctionAccepted = correctionProductId !== null && result.items.some((item) =>
          item.productId === correctionProductId && item.reason === null);
        if (save && correctionAccepted) setItems(repriced);
        setMessage(stockMessage(result, repriced) || 'Cart stock is unavailable. Please try again.');
        return correctionAccepted;
      }
      if (save) setItems(repriced);
      setMessage(successMessage);
      return true;
    } catch {
      if (startedAt !== revision.current) return false;
      setMessage('Stock could not be checked. Please try again.');
      return false;
    } finally {
      if (startedAt === revision.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }

  function addItem(product) {
    const existing = items.find((item) => item.product.id === product.id);
    const proposed = existing
      ? items.map((item) => item.product.id === product.id ? { ...item, quantity: item.quantity + 1 } : item)
      : [...items, { product, quantity: 1 }];
    return check(proposed, `${product.name} added to cart.`, true);
  }

  function updateQuantity(productId, quantity) {
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setMessage('Quantity must be a positive whole number.');
      return false;
    }
    const previousQuantity = items.find((item) => item.product.id === productId)?.quantity;
    return check(items.map((item) => item.product.id === productId ? { ...item, quantity } : item),
      'Cart quantity updated.', true, quantity < previousQuantity ? productId : null);
  }

  function removeItem(productId) {
    if (pending.current) return;
    setItems((current) => current.filter((item) => item.product.id !== productId));
    setMessage('Item removed. Check stock again after changing your cart.');
  }

  function clearCart(nextMessage = 'Cart cleared after a successful order.') {
    // A stock response from before sign-out must not restore the previous cart.
    revision.current++;
    pending.current = false;
    setBusy(false);
    setItems([]);
    setMessage(nextMessage);
  }

  return { items, busy, message, addItem, updateQuantity, removeItem, clearCart, switchAccount,
    checkStock: () => check(items, 'All cart items are currently in stock. Stock is not reserved.'),
    count: items.reduce((total, item) => total + item.quantity, 0) };
}
