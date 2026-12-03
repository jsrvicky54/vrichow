(function () {
  'use strict';

  var form = document.querySelector('.form-builder');
  var list = document.getElementById('form-fields');
  var template = document.getElementById('form-field-template');
  var addButton = document.getElementById('add-form-field');
  var output = document.getElementById('form-fields-json');
  if (!form || !list || !template || !addButton || !output) return;

  function updateRow(row, index) {
    row.querySelector('[data-field-number]').textContent = 'Field ' + (index + 1);
    var type = row.querySelector('[data-property="type"]').value;
    row.querySelector('[data-options-wrap]').hidden = type !== 'select';
  }

  function refreshRows() {
    Array.prototype.forEach.call(list.querySelectorAll('[data-field-row]'), updateRow);
    addButton.disabled = list.querySelectorAll('[data-field-row]').length >= 50;
  }

  function addRow() {
    if (list.querySelectorAll('[data-field-row]').length >= 50) return;
    list.appendChild(template.content.cloneNode(true));
    refreshRows();
  }

  addButton.addEventListener('click', addRow);
  list.addEventListener('click', function (event) {
    if (!event.target.matches('[data-remove-field]')) return;
    var rows = list.querySelectorAll('[data-field-row]');
    if (rows.length <= 1) return;
    event.target.closest('[data-field-row]').remove();
    refreshRows();
  });
  list.addEventListener('change', function (event) {
    if (event.target.matches('[data-property="type"]')) {
      updateRow(event.target.closest('[data-field-row]'), 0);
    }
  });

  form.addEventListener('submit', function (event) {
    var rows = list.querySelectorAll('[data-field-row]');
    var fields = Array.prototype.map.call(rows, function (row) {
      return {
        key: row.getAttribute('data-key'),
        label: row.querySelector('[data-property="label"]').value,
        type: row.querySelector('[data-property="type"]').value,
        required: row.querySelector('[data-property="required"]').checked,
        options: row.querySelector('[data-property="options"]').value
      };
    });
    if (!fields.length) {
      event.preventDefault();
      return;
    }
    output.value = JSON.stringify(fields);
  });

  refreshRows();
})();
