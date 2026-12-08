/**
 * One onEdit for the whole Sheet. Apps Script allows only one function named
 * onEdit per project, so both behaviours live here:
 *   💳 tab, column G   → "Not Paid" tints the row, "Paid" clears it and stamps the date in K
 *   year tab, column C → typing "petrol" copies the date and amount to the Petrol tab
 */
function onEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  if (name === '💳') onCardEdit_(e, sheet);
  else if (/^(Expenses )?\d{4}$/.test(name)) onExpenseEdit_(e, sheet);
}

function onCardEdit_(e, sheet) {
  const range = e.range;
  if (range.getColumn() !== 7 || !range.getValue()) return;   // column G: status
  const row = range.getRow();
  const status = String(range.getValue()).trim();
  const rowRange = sheet.getRange(row, 2, 1, 9);               // columns B to J
  if (status === 'Not Paid') {
    rowRange.setBackground('#d9ead3');                         // light green
  } else if (status === 'Paid') {
    rowRange.setBackground(null);
    sheet.getRange(row, 11).setValue(new Date());              // column K: paid on
  }
}

function onExpenseEdit_(e, sheet) {
  const range = e.range;
  if (range.getColumn() !== 3) return;                         // column C: name
  if (String(range.getValue()).trim().toLowerCase() !== 'petrol') return;
  const row = range.getRow();
  const date = sheet.getRange(row, 2).getValue();              // column B
  const amount = sheet.getRange(row, 4).getValue();            // column D
  const petrol = e.source.getSheetByName('Petrol');
  if (!petrol) return;
  let next = 13;                                               // Petrol log starts at row 13
  while (petrol.getRange(next, 1).getValue() !== '') next++;
  petrol.getRange(next, 1).setValue(date);
  petrol.getRange(next, 2).setValue(amount);
}
