import { buildQuery } from '@arranger/middleware';
import { Client } from '@elastic/elasticsearch';
import xl from 'excel4node';
import { Response } from 'express';
import flattenDeep from 'lodash/flattenDeep';
import uniq from 'lodash/uniq';

import * as env from '../../config/env';
import { executeSearchAfterQuery } from '../../utils/esUtils';
import {
    findValueInField,
    generateColumnsForProperty,
    getExtendedConfigs,
    getNestedFields,
} from '../../utils/extendedMappingUtils';
import ExtendedReportConfigs from '../../utils/extendedReportConfigs';
import ExtendedReportSheetConfigs from '../../utils/extendedReportSheetConfigs';
import { Sqon } from '../../utils/setsTypes';
import { resolveSetsInSqon } from '../../utils/sqonUtils';

const EMPTY_HEADER = '--';

// ========= //
/*
 * FIXME Data model for mondo dxs changed. It contains, for a given participant, dxs that do not belong to the participant.
 * Only those tagged "is_tagged": true are wanted. For now, we'll use a patch waiting for the model to be changed.
 * */
const isTaggedDxPatchNeeded = sheetConfig =>
    sheetConfig.sheetName === 'Diagnoses' && sheetConfig.columns.some(c => c.field === 'diagnoses.mondo_id_diagnosis');

const patchSourceIfNeeded = (source, sheetConfig) =>
    isTaggedDxPatchNeeded(sheetConfig) ? [...source, 'diagnoses.is_tagged'] : source;

const patchChunkIfNeeded = (sheetConfig, chunk) => {
    if (!isTaggedDxPatchNeeded(sheetConfig)) {
        return chunk;
    }
    return chunk.reduce((acc, sourceOutput) => {
        if (Array.isArray(sourceOutput.diagnoses)) {
            const taggedDiagnoses = sourceOutput.diagnoses.filter(dx => dx.is_tagged);
            return [...acc, { ...sourceOutput, diagnoses: taggedDiagnoses }];
        }
        return [...acc, sourceOutput];
    }, []);
};
// ===== //

const makeReportQuery = async (
    extendedConfig: object,
    sqon: Sqon,
    sheetConfig: ExtendedReportSheetConfigs,
    userId: string,
    accessToken: string,
) => {
    const nestedFields = getNestedFields(extendedConfig);
    const newSqon = await resolveSetsInSqon(sqon, userId, accessToken);
    const query = buildQuery({ nestedFields, filters: newSqon });
    const source = uniq(flattenDeep(sheetConfig.columns.map(col => col.additionalFields.concat(col.field))));
    const { sort } = sheetConfig; // "sort" is necessary to activate "search_after"

    return { query, _source: patchSourceIfNeeded(source, sheetConfig), sort };
};

const addHeaderCellByType = ws => (columnConfig, columnIndex) => {
    ws.cell(1, columnIndex + 1).string(columnConfig.header || EMPTY_HEADER);
};

export const EMPTY_VALUE = '--';

/**
 * A value is considered empty when it is null, undefined, a blank string,
 * or an array whose elements are all empty.
 */
export const isEmptyValue = (value: unknown): boolean => {
    if (value === null || value === undefined) {
        return true;
    }
    if (typeof value === 'string') {
        return value.trim() === '';
    }
    if (Array.isArray(value)) {
        return value.every(isEmptyValue);
    }
    return false;
};

const emptyCell = (val, cell) => cell.string(EMPTY_VALUE);
const setCellValueByType = {
    string: (val, cell) => cell.string(String(val)),
    boolean: (val, cell) => cell.bool(val),
    number: (val, cell) => cell.number(val),
    object: (val, cell) => cell.string(String(val)),
};

const addCellByType = (ws, rowIndex, resultRow) =>
    // use the correct type of cell
    (columnConfig, columnIndex) => {
        // Cells are one based, first parameter being the row, second the column
        //  e.g. ws.cell(1, 3) is C1
        const rawValue = findValueInField(resultRow, columnConfig.field);
        const value = columnConfig.transform(rawValue, resultRow);
        const cell = ws.cell(rowIndex, columnIndex + 1);
        const setter = isEmptyValue(value) ? emptyCell : setCellValueByType[typeof value] || emptyCell;
        setter(value, cell);
    };

/**
 * Returns a default filename for the report, in case none was provided.
 */
const getDefaultFilename = (): string => {
    // report_YYYYMMDD.xlsx
    const dateStamp = new Date()
        .toISOString()
        .slice(0, 10)
        .replace(/-/g, '');
    return `report_${dateStamp}.xlsx`;
};

/**
 * Generate and stream a report to `res`.
 */
export default async function generateExcelReport(
    es: Client,
    res: Response,
    sqon: Sqon,
    filename: string,
    normalizedConfigs: ExtendedReportConfigs,
    userId: string,
    accessToken: string,
): Promise<void> {
    // create the Excel Workbook
    const wb = new xl.Workbook();

    // generate the report for each sheet
    await Promise.all(
        normalizedConfigs.sheets.map(async sheetConfig => {
            const ws = wb.addWorksheet(sheetConfig.sheetName);

            // prepare the ES query
            console.time(`getExtendedConfigs-${sheetConfig.sheetName}`);
            const extendedConfig = await getExtendedConfigs(accessToken, normalizedConfigs.indexName);
            console.timeEnd(`getExtendedConfigs-${sheetConfig.sheetName}`);

            const searchParams = await makeReportQuery(extendedConfig, sqon, sheetConfig, userId, accessToken);
            // add the header row
            sheetConfig.columns.forEach(addHeaderCellByType(ws));

            // wrap in an object to avoid closure shenanigans
            // row index is one based, 1 is the header row
            const wrapper = { rowIndex: 2 };
            try {
                console.time(`executeSearchAfterQuery ${sheetConfig.sheetName}`);
                await executeSearchAfterQuery(es, normalizedConfigs.alias, searchParams, {
                    onPageFetched: rawChunk => {
                        // bring back nested nodes to the root document to have a flat array to handle
                        const chunk = patchChunkIfNeeded(sheetConfig, rawChunk);
                        const effectiveRows = sheetConfig.root
                            ? chunk.reduce((rows, row) => {
                                  const result = rows.concat(generateColumnsForProperty(row, sheetConfig.root));
                                  return result;
                              }, [])
                            : chunk;
                        // add data to the worksheet
                        effectiveRows.forEach(row => {
                            const cellAppender = addCellByType(ws, wrapper.rowIndex, row);
                            sheetConfig.columns.forEach(cellAppender);
                            wrapper.rowIndex += 1;
                        });
                    },
                    onFinish: () => {},
                    pageSize: env.ES_QUERY_MAX_SIZE,
                });
                console.timeEnd(`executeSearchAfterQuery ${sheetConfig.sheetName}`);
            } catch (err) {
                console.error(`Error while fetching the data for sheet "${sheetConfig.sheetName}"`);
                throw err;
            }
        }),
    );

    // finalize the file here and stream it back
    console.time(`write report`);
    const reportFilename = `${filename}.xlsx` || getDefaultFilename();
    wb.write(reportFilename, res);
    console.timeEnd(`write report`);
}
