/**
 * Joins every value of a multi-valued field (race, ethnicity) with "; " for a report cell.
 * Documents indexed before hold a single string, which is returned as is.
 */
const joinMultiValues = (value: string | string[] | null | undefined): string => {
    if (value === null || value === undefined) {
        return '';
    }
    return Array.isArray(value) ? value.join('; ') : String(value);
};

export default joinMultiValues;
