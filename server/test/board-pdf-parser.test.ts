import assert from 'node:assert/strict';
import { parseAnswerKeyText, parseMcqQuestionsText } from '../src/routes/board.routes';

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
const marked = parseMcqQuestionsText(`Question 1 What is 2 + 2? [2 marks] Option A) 3 Option B) 4 Option C) 5 Option D) 6
Question 2 प्रकाश का वेग? 1 अंक A. कम B. अधिक C. स्थिर D. शून्य
Answer Key: 1-B 2-C`);
assert.equal(marked.statistics.questionsImported, 2);
assert.equal(marked.questions[0].maximumMarks, 2);
assert.equal(marked.questions[0].correctOption, 'B');
assert.equal(marked.questions[1].maximumMarks, 1);
assert.equal(marked.questions[1].correctOption, 'C');
assert.equal(marked.statistics.optionsImported, 8);
console.log('board PDF parser regression checks passed');

const expected = 'B,C,D,A,C,B,D,A,C,B,A,D,C,B,D,A,C,B,D,A,D,B,C,A,D,B,C,A,D,B,C,A,D,B,C,A,D,B,C,A,D,B,C,A,D,B,A,C,D,B'.split(',');
const answerText = expected.map((answer, index) => `${index + 1}. ${answer}`).join('  ');
const answerKey = parseAnswerKeyText(answerText);
assert.equal(answerKey.statistics.answersExtracted, 50);
assert.deepEqual(answerKey.answers.map((answer) => answer.correctOption), expected);
assert.equal(answerKey.warnings.length, 0);
const hindiKey = parseAnswerKeyText('Q1 – ख  Q2: ग  प्रश्न 3 - घ  4. A');
assert.deepEqual(hindiKey.answers.map((answer) => answer.correctOption), ['B', 'C', 'D', 'A']);
console.log('answer-key parser regression checks passed');

const standaloneNumbers = parseMcqQuestionsText(`1\nपहला प्रश्न? (A) एक (B) दो (C) तीन (D) चार\n2\nदूसरा प्रश्न? A. लाल B. नीला C. हरा D. काला`);
assert.equal(standaloneNumbers.statistics.questionsImported, 2);
assert.equal(standaloneNumbers.statistics.optionsImported, 8);
assert.equal(standaloneNumbers.questions[0].title, 'पहला प्रश्न?');
assert.equal(standaloneNumbers.questions[1].optionD, 'काला');
console.log('standalone question-number regression checks passed');
