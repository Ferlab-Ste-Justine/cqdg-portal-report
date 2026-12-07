import { expect } from 'chai';

import { findValueInField } from '../../utils/extendedMappingUtils';
import joinMultiValues from './joinMultiValues';

describe('joinMultiValues', () => {
    it('joins every value with "; "', () => {
        expect(joinMultiValues(['White', 'Black'])).to.equal('White; Black');
        expect(joinMultiValues(['White'])).to.equal('White');
    });

    it('returns a single string as is (documents indexed before CQDG-1725)', () => {
        expect(joinMultiValues('White')).to.equal('White');
    });

    it('returns an empty string when there is no value', () => {
        expect(joinMultiValues([])).to.equal('');
        expect(joinMultiValues(null)).to.equal('');
        expect(joinMultiValues(undefined)).to.equal('');
    });

    it('gives empty cells for a legacy ethnicity string', () => {
        // Before, `ethnicity` was the deprecated QCEthnicity string
        const row = { ethnicity: 'French Canadian' };
        expect(joinMultiValues(findValueInField(row, 'ethnicity.display'))).to.equal('');
        expect(joinMultiValues(findValueInField(row, 'ethnicity.another_category'))).to.equal('');
    });
});
