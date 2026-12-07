import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareEditorial,editorialPrompt} from '../src/lib/editorial-review';
test('editing preserves the exact source and its artifact identity and does not authorize submission',()=>{
 const original='2026년 12월 5일, 1,000명. “실제 원문” https://example.com/source';
 const prompt=editorialPrompt(original,'a'.repeat(64));
 assert.ok(prompt.includes(original));assert.match(prompt,/제출·발송·게시하지/);assert.ok(prompt.includes('a'.repeat(64)));
 assert.throws(()=>editorialPrompt('a'.repeat(9501),'a'.repeat(64)));
});
test('changed numbers, dates, quotes and citations require review; plain prose changes do not prove facts',()=>{
 const before='2026년 12월 5일 1,000명. “실제 원문” https://example.com/source';
 const changes=compareEditorial(before,'2026년 12월 6일 900명. “새로운 인용” https://example.com/other');
 assert.ok(changes.removed.includes('수치: 5일'));assert.ok(changes.added.includes('수치: 900명'));
 assert.ok(changes.removed.includes('인용: 실제 원문'));assert.ok(changes.added.includes('링크: https://example.com/other'));
 assert.deepEqual(compareEditorial('5명이 참여했습니다.','참여자는 5명이었습니다.'),{removed:[],added:[]});
});
