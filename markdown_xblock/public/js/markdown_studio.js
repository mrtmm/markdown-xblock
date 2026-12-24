/**
 * Studio editor for the Markdown XBlock.
 *
 * Runtime-agnostic: depends on neither jQuery nor on document-wide globals, so that it works both in the
 * legacy Studio page and inside the iframe used by the Libraries v2 authoring MFE. Everything is scoped
 * to the `element` the runtime hands us.
 */
function MarkdownXBlock(runtime, element) {
  'use strict';

  // Some runtimes pass a jQuery object, others a DOM element.
  const root = (element && typeof element[0] !== 'undefined') ? element[0] : element;

  function getCookie(name) {
    const match = document.cookie.split('; ').find(function (row) { return row.indexOf(name + '=') === 0; });
    return match ? decodeURIComponent(match.substring(name.length + 1)) : null;
  }

  function post(url, payload) {
    const headers = {'Content-Type': 'application/json'};
    const csrf = getCookie('csrftoken');
    if (csrf) {
      headers['X-CSRFToken'] = csrf;
    }
    return fetch(url, {
      method: 'POST',
      headers: headers,
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    }).then(function (response) {
      return response.text().then(function (text) {
        if (!response.ok) {
          const error = new Error(text);
          error.responseText = text;
          throw error;
        }
        return text ? JSON.parse(text) : {};
      });
    });
  }

  // --- Tabs -------------------------------------------------------------------------------------------------
  const tabButtons = root.querySelectorAll('.tablinks');
  const tabPanels = root.querySelectorAll('.tabcontent');
  let editor = null;

  function openTab(name) {
    tabPanels.forEach(function (panel) {
      panel.style.display = panel.getAttribute('data-tab-content') === name ? 'block' : 'none';
    });
    tabButtons.forEach(function (button) {
      const active = button.getAttribute('data-tab') === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (name === 'editor' && editor) {
      editor.refresh();  // CodeMirror measures badly while hidden.
    }
  }

  tabButtons.forEach(function (button) {
    button.addEventListener('click', function (event) {
      event.preventDefault();
      openTab(button.getAttribute('data-tab'));
    });
  });

  // --- Markdown editor --------------------------------------------------------------------------------------
  const textarea = root.querySelector('textarea.markdown-textarea');
  openTab('editor');
  if (typeof CodeMirror !== 'undefined') {
    editor = CodeMirror.fromTextArea(textarea, {
      mode: 'markdown',
      lineNumbers: true,
      matchBrackets: true,
      lineWrapping: true,
      viewportMargin: Infinity,  // Render everything so the editor can grow to fit its content.
      theme: 'default'
    });
    editor.refresh();
  }

  function getContent() {
    return editor ? editor.getValue() : textarea.value;
  }

  // --- Settings fields (same markup/contract as xblock-utils' StudioEditableXBlockMixin) --------------------
  function extractFields() {
    const fields = [];

    function wire(wrapper, onReset) {
      const resetButton = wrapper.querySelector('button.setting-clear');
      function markSet() {
        wrapper.classList.add('is-set');
        if (resetButton) {
          resetButton.classList.remove('inactive');
          resetButton.classList.add('active');
        }
      }
      if (resetButton) {
        resetButton.addEventListener('click', function () {
          onReset();
          wrapper.classList.remove('is-set');
          resetButton.classList.remove('active');
          resetButton.classList.add('inactive');
        });
      }
      return markSet;
    }

    root.querySelectorAll('.field-data-control').forEach(function (control) {
      const wrapper = control.closest('li');
      const type = wrapper.getAttribute('data-cast');
      const markSet = wire(wrapper, function () {
        control.value = wrapper.getAttribute('data-default');
      });
      ['change', 'input', 'paste'].forEach(function (evt) {
        control.addEventListener(evt, markSet);
      });

      fields.push({
        name: wrapper.getAttribute('data-field-name'),
        isSet: function () { return wrapper.classList.contains('is-set'); },
        val: function () {
          let val = control.value;
          if (type === 'boolean') {
            return val === 'true' || val === '1';
          }
          if (type === 'integer') {
            return parseInt(val, 10);
          }
          if (type === 'float') {
            return parseFloat(val);
          }
          if (type === 'generic' || type === 'list' || type === 'set') {
            val = val.trim();
            return val === '' ? null : JSON.parse(val);
          }
          return val;
        }
      });
    });

    root.querySelectorAll('.wrapper-list-settings .list-set').forEach(function (list) {
      const checkboxes = list.querySelectorAll('input');
      const wrapper = list.closest('li');
      const markSet = wire(wrapper, function () {
        const defaults = JSON.parse(wrapper.getAttribute('data-default'));
        checkboxes.forEach(function (box) {
          box.checked = defaults.indexOf(JSON.parse(box.value)) > -1;
        });
      });
      checkboxes.forEach(function (box) {
        ['change', 'input'].forEach(function (evt) { box.addEventListener(evt, markSet); });
      });

      fields.push({
        name: wrapper.getAttribute('data-field-name'),
        isSet: function () { return wrapper.classList.contains('is-set'); },
        val: function () {
          const val = [];
          checkboxes.forEach(function (box) {
            if (box.checked) {
              val.push(JSON.parse(box.value));
            }
          });
          return val;
        }
      });
    });

    return fields;
  }

  const fields = extractFields();

  function getSettingsValues() {
    const values = {};
    const defaults = [];
    fields.forEach(function (field) {
      if (field.isSet()) {
        values[field.name] = field.val();
      } else {
        defaults.push(field.name);
      }
    });
    return {values: values, defaults: defaults};
  }

  // --- Save / cancel ----------------------------------------------------------------------------------------
  const GENERIC_ERROR = 'This may be happening because of an error with our server or your internet connection. ' +
    'Try refreshing the page or making sure you are online.';

  function errorFrom(error) {
    if (!error || !error.responseText) {
      return GENERIC_ERROR;
    }
    try {
      const message = JSON.parse(error.responseText).error;
      if (message && typeof message === 'object' && message.messages) {
        return message.messages.map(function (msg) { return msg.text; }).join(', ');
      }
      return message || GENERIC_ERROR;
    } catch (parseError) {
      return error.responseText.substr(0, 300);
    }
  }

  function save() {
    const settingsUrl = runtime.handlerUrl(element, 'submit_studio_edits');
    const contentUrl = runtime.handlerUrl(element, 'update_content');
    let settings;
    try {
      settings = getSettingsValues();
    } catch (error) {
      runtime.notify('error', {title: 'Unable to update settings', message: error.message});
      return;
    }
    const content = getContent();

    runtime.notify('save', {state: 'start', message: 'Saving'});
    post(settingsUrl, settings).then(function () {
      return post(contentUrl, {content: content}).then(function () {
        runtime.notify('save', {state: 'end'});
      }, function () {
        runtime.notify('error', {title: 'Unable to update content', message: GENERIC_ERROR});
      });
    }, function (error) {
      runtime.notify('error', {title: 'Unable to update settings', message: errorFrom(error)});
    });
  }

  root.querySelectorAll('.save-button').forEach(function (button) {
    button.addEventListener('click', function (event) {
      event.preventDefault();
      save();
    });
  });
  root.querySelectorAll('.cancel-button').forEach(function (button) {
    button.addEventListener('click', function (event) {
      event.preventDefault();
      runtime.notify('cancel', {});
    });
  });
}
