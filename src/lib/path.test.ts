import { expect, it } from 'vitest';
import { searchPath, parseSearchPath, displayName, isRealPath, parseTagPath } from './path';
it.each([null, '', '/Users/日本語:a%/'])('search round trip %s', scope => { const p=searchPath('日本語:/% file',scope); expect(parseSearchPath(p)).toEqual({query:'日本語:/% file',scope:scope || null}); expect(isRealPath(p)).toBe(false); expect(parseTagPath(p)).toBeNull(); });
it('search display name',()=>expect(displayName(searchPath('メモ',null))).toBe('「メモ」の検索結果'));
it('rejects other or malformed paths',()=>{expect(parseSearchPath('/Users')).toBeNull(); expect(parseSearchPath('search:%:q')).toBeNull();});
