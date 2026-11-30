import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_COMMENT_LENGTH, ReviewInputError, parseProductId, parseReviewInput } from '../src/reviewRoutes.js';

test('ratings must be integers from 1 to 5', () => {
  for (const rating of [1, 3, 5]) assert.deepEqual(parseReviewInput({ rating }), { rating });
  for (const rating of [0, 6, -1, 4.5, '4', null, true, Number.NaN, 1e309]) {
    assert.throws(() => parseReviewInput({ rating }), ReviewInputError, String(rating));
  }
});

test('comments are trimmed, non-empty, bounded and well-formed text', () => {
  assert.deepEqual(parseReviewInput({ comment: '  Smells great  ' }), { comment: 'Smells great' });
  assert.equal(parseReviewInput({ comment: 'x'.repeat(MAX_COMMENT_LENGTH) }).comment.length, MAX_COMMENT_LENGTH);
  for (const comment of ['', '   ', 'x'.repeat(MAX_COMMENT_LENGTH + 1), 42, null, ['text'], '\uD800']) {
    assert.throws(() => parseReviewInput({ comment }), ReviewInputError);
  }
});

test('a rating and a comment can be sent together or separately', () => {
  assert.deepEqual(parseReviewInput({ rating: 4, comment: 'Nice' }), { rating: 4, comment: 'Nice' });
  assert.deepEqual(parseReviewInput({ rating: 2 }, ['rating']), { rating: 2 });
  assert.deepEqual(parseReviewInput({ comment: 'Nice' }, ['comment']), { comment: 'Nice' });
  assert.throws(() => parseReviewInput({}), /Send rating or comment/);
  assert.throws(() => parseReviewInput({ comment: 'Nice' }, ['rating']), /Unknown field: comment/);
  assert.throws(() => parseReviewInput({ rating: 3 }, ['comment']), /Unknown field: rating/);
});

test('the customer comes from the session, so identity fields in the body are rejected', () => {
  for (const key of ['customerId', 'userId', 'status']) {
    assert.throws(() => parseReviewInput({ rating: 5, [key]: 1 }), /Unknown field/);
  }
  for (const body of [null, [], 'rating=5', 5]) assert.throws(() => parseReviewInput(body), ReviewInputError);
});

test('product ids are positive 32-bit integers', () => {
  assert.equal(parseProductId('1'), 1);
  assert.equal(parseProductId('2147483647'), 2147483647);
  for (const raw of ['0', '-1', '01', '1.5', 'abc', '2147483648', '']) assert.equal(parseProductId(raw), null, raw);
});
