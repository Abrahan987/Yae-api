import test from 'node:test';
import assert from 'node:assert/strict';
import {videoId,equalSecret} from '../dist/core.js';
test('URLs de video permitidas y normalizadas',()=>{
 for(const s of ['Abc_123-xyz','https://youtu.be/Abc_123-xyz?t=3','https://www.youtube.com/watch?v=Abc_123-xyz&list=abc','https://m.youtube.com/shorts/Abc_123-xyz'])assert.equal(videoId(s),'Abc_123-xyz');
});
test('rechaza URLs externas, credenciales y listas',()=>{
 for(const s of ['http://youtube.com/watch?v=Abc_123-xyz','https://youtube.com.evil.test/watch?v=Abc_123-xyz','https://x@youtube.com/watch?v=Abc_123-xyz','https://youtube.com/playlist?list=abc','--help','http://127.0.0.1'])assert.throws(()=>videoId(s),{code:'INVALID_URL'});
});
test('secretos exactos',()=>{assert.ok(equalSecret('abc','abc'));assert.ok(!equalSecret('abc','abd'));assert.ok(!equalSecret('abc','a'));});
