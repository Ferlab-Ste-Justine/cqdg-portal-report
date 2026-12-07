/* eslint-disable no-unused-expressions */
import { expect } from 'chai';

import { EMPTY_VALUE, isEmptyValue } from './generateExcelReport';

describe('isEmptyValue', () => {
    it('uses a double dash as empty value', () => {
        expect(EMPTY_VALUE).to.equal('--');
    });

    it('returns true for null and undefined', () => {
        expect(isEmptyValue(null)).to.be.true;
        expect(isEmptyValue(undefined)).to.be.true;
    });

    it('returns true for empty or blank strings', () => {
        expect(isEmptyValue('')).to.be.true;
        expect(isEmptyValue('   ')).to.be.true;
    });

    it('returns true for arrays containing only empty values', () => {
        expect(isEmptyValue([])).to.be.true;
        expect(isEmptyValue([null, undefined, '', ' '])).to.be.true;
        expect(isEmptyValue([[], ['']])).to.be.true;
    });

    it('returns false for non-empty values', () => {
        expect(isEmptyValue('value')).to.be.false;
        expect(isEmptyValue(0)).to.be.false;
        expect(isEmptyValue(false)).to.be.false;
        expect(isEmptyValue(['', 'value'])).to.be.false;
        expect(isEmptyValue({})).to.be.false;
    });
});
