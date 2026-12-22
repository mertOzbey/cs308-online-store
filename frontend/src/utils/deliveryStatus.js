/** Next allowed delivery status for SCRUM-103 admin UI (contract M / SCRUM-98). */
export const DELIVERY_STATUSES = Object.freeze([
  'processing',
  'in-transit',
  'delivered',
  'cancelled',
])

export function nextDeliveryStatus(status) {
  if (status === 'processing') return 'in-transit'
  if (status === 'in-transit') return 'delivered'
  return null
}

export function deliveryStatusLabel(status) {
  if (status === 'in-transit') return 'In transit'
  if (status === 'processing') return 'Processing'
  if (status === 'delivered') return 'Delivered'
  if (status === 'cancelled') return 'Cancelled'
  return status
}

export function nextDeliveryActionLabel(status) {
  const next = nextDeliveryStatus(status)
  if (next === 'in-transit') return 'Mark in transit'
  if (next === 'delivered') return 'Mark delivered'
  return null
}
