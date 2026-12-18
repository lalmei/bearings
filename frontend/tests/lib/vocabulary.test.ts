import {expect, test} from 'bun:test';
import {editVocabulary, effectiveTerms, finishVocabulary, linkVocabulary, loadVocabulary, prepareVocabulary, startingVocabulary, suggestTerms} from '../../src/lib/vocabulary';

test('prioritize session spellings and enforce a UTF-8 budget', () => {
  expect(effectiveTerms({session: ['Terreaux'], project: ['TERREAUX', 'Maya'], personal: ['Jon']}))
    .toEqual(['Terreaux', 'Maya', 'Jon']);
  const words = effectiveTerms({session: [], project: [], personal: Array.from({length:100}, (_,i) => 'Έλενα ' + i)});
  expect(new TextEncoder().encode(words.join(', ')).length).toBeLessThanOrEqual(384);
  expect(words.length).toBeLessThan(40);
});

test('linked material terms are suggestions only', () => {
  expect(suggestTerms([{text: 'The SureWerx team uses SKU42 and SureWerx.'}])).toEqual(['SureWerx','SKU42']);
});

test('session terms expire and project terms stay with the linked project', () => {
  const storage = () => {
    const entries = new Map<string,string>();
    return {getItem:(k:string) => entries.get(k), setItem:(k:string,v:string) => entries.set(k,v), removeItem:(k:string) => entries.delete(k)};
  };
  const descriptors = new Map<string,PropertyDescriptor|undefined>();
  try {
    for (const [k,value] of Object.entries({localStorage:storage(),sessionStorage:storage(),window:new EventTarget()})) {
      descriptors.set(k,Object.getOwnPropertyDescriptor(globalThis,k));
      Object.defineProperty(globalThis,k,{configurable:true,value});
    }
    const v = loadVocabulary('one','p1');
    linkVocabulary('one','p1');
    expect(editVocabulary(v,{scope:'personal',term:'  Jo   Lee ',remove:false})).toBeUndefined();
    expect(editVocabulary(v,{scope:'personal',term:'jo lee',remove:false})).toBeDefined();
    expect(editVocabulary(v,{scope:'project',projectId:'p1',term:'Northline',remove:false})).toBeUndefined();
    expect(editVocabulary(v,{scope:'project',projectId:'p2',term:'South',remove:false})).toBeDefined();
    editVocabulary(v,{scope:'session',term:'Friday',remove:false});
    expect(startingVocabulary()).toEqual(['Jo Lee']);
    const release = prepareVocabulary('p1');
    try {
      expect(startingVocabulary()).toEqual(['Northline','Jo Lee']);
    } finally {
      release();
    }
    expect(startingVocabulary()).toEqual(['Jo Lee']);
    expect(finishVocabulary('one')).toEqual(['Friday','Northline','Jo Lee']);
    expect(finishVocabulary('one')).toEqual(['Jo Lee']);
    expect(loadVocabulary('two','p2').project).toEqual([]);
    expect(loadVocabulary('two','p1').project).toEqual(['Northline']);
    editVocabulary(v,{scope:'personal',term:'Jo Lee',remove:true});
    expect(finishVocabulary(null)).toEqual([]);
  } finally {
    for(const [key,descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else Reflect.deleteProperty(globalThis,key);
    }
  }
});
