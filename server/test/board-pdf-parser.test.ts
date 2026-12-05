import assert from 'node:assert/strict';
import { parseMcqQuestionsText } from '../src/routes/board.routes';

const parsed = parseMcqQuestionsText(`Page 1 of 2
1. हाइड्रोजन का सूत्र (A) H₂ (B) H₂O (C) CO₂ (D) CH₄
2. यह प्रश्न दो पंक्तियों में
जारी है। (क) पहला विकल्प (ख) दूसरा विकल्प
(ग) तीसरा विकल्प (घ) चौथा विकल्प
3. बिना स्पेस(A)एक (B)दो(C)तीन(D)चार
उत्तरमाला 1-A 2-B 3-C 4-D
Page 2 of 2`);

assert.equal(parsed.statistics.questionsImported, 3);
assert.equal(parsed.statistics.optionsImported, 12);
assert.equal(parsed.questions[0].optionA, 'H₂');
assert.equal(parsed.questions[0].optionD, 'CH₄');
assert.equal(parsed.questions[1].title.includes('जारी है'), true);
assert.equal(parsed.questions[1].optionA, 'पहला विकल्प');
assert.equal(parsed.questions[2].optionC, 'तीन');
assert.equal(parsed.questions[2].optionD, 'चार');
console.log('board PDF parser regression checks passed');
