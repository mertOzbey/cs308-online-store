import { expect, it } from 'vitest'
import {
  deliveryStatusLabel,
  nextDeliveryActionLabel,
  nextDeliveryStatus,
} from './deliveryStatus.js'
it('labels cancelled orders and keeps them terminal', () => {
  expect(deliveryStatusLabel('cancelled')).toBe('Cancelled')
  expect(nextDeliveryStatus('cancelled')).toBeNull()
  expect(nextDeliveryActionLabel('cancelled')).toBeNull()
})

it('advances processing to in-transit then delivered', () => {
  expect(nextDeliveryStatus('processing')).toBe('in-transit')
  expect(nextDeliveryStatus('in-transit')).toBe('delivered')
  expect(nextDeliveryStatus('delivered')).toBeNull()
  expect(nextDeliveryStatus('unknown')).toBeNull()
})

it('labels statuses and next actions for the admin UI', () => {
  expect(deliveryStatusLabel('processing')).toBe('Processing')
  expect(deliveryStatusLabel('in-transit')).toBe('In transit')
  expect(deliveryStatusLabel('delivered')).toBe('Delivered')

  expect(nextDeliveryActionLabel('processing')).toBe('Mark in transit')
  expect(nextDeliveryActionLabel('in-transit')).toBe('Mark delivered')
  expect(nextDeliveryActionLabel('delivered')).toBeNull()
})
