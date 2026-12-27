(() => {
  'use strict';
  const find = id => document.getElementById(id);
  const drop = find('drop');
  const picker = find('photo');
  const outputs = [...document.querySelectorAll('input[name="output"]')];
  const format = () => outputs.find(el => el.checked).value;
  const sample = find('sample');
  const save = find('save');
  // Keep previously cached versions of the static page usable during a rollout.
  const result = find('result') || document.createElement('div');
  const again = find('again') || document.createElement('a');
  if (!find('result')) save.after(result);
  if (!find('again')) {
    again.textContent = 'Download again';
    result.append(again);
  }
  const extensions = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);
  let file = null;
  let busy = false;
  let downloadUrl = null;
  let selection = 0;

  function message(value = '', error = false) {
    find('status').classList.toggle('error', error);
    find('status').textContent = value;
  }
  function clearResult() {
    result.hidden = true;
    again.removeAttribute('href');
    again.download = '';
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = null;
  }
  function updateFormat() {
    clearResult();
    message();
    save.hidden = !file;
    save.textContent = 'Download ' + format().toUpperCase();
  }
  function select(photo) {
    if (busy) return;
    selection++;
    file = photo;
    picker.value = '';
    sample.hidden = find('empty').hidden = !!file;
    find('selected').hidden = !file;
    updateFormat();
    find('filename').textContent = file?.name || '';
    if (file) {
      find('file-type').textContent = (extensions.get(file.type) || file.name.match(/\.(jpe?g|png|webp)$/i)?.[1] || 'IMG').toUpperCase();
      find('size').textContent = file.size > 1048576
        ? (file.size / 1048576).toFixed(1) + ' MiB' : Math.ceil(file.size / 1024) + ' KiB';
      save.focus({preventScroll:true});
    } else {
      find('file-type').textContent = 'IMG';
      find('size').textContent = '';
      find('choose').focus({preventScroll:true});
    }
  }
  function rejectSelection(reason) {
    select(null);
    message(reason, true);
  }
  function choose(files) {
    if (busy) return;
    if (files?.length !== 1) return rejectSelection('Choose one JPG, PNG or WebP image at a time.');
    const photo = files[0];
    if (!photo.size) return rejectSelection('This file is empty. Choose another image.');
    if (photo.size > 16 * 1024 * 1024) return rejectSelection('Choose a photo of 16 MiB or less.');
    if (!extensions.has(photo.type) && !/\.(jpe?g|png|webp)$/i.test(photo.name)) {
      return rejectSelection('Choose a still JPG, PNG or WebP image.');
    }
    select(photo);
  }
  find('choose').onclick = () => { selection++; picker.value = ''; picker.click(); };
  picker.onchange = () => choose(picker.files);
  find('clear').onclick = () => select(null);
  outputs.forEach(el => el.onchange = updateFormat);
  drop.ondragover = event => { event.preventDefault(); if (!busy) drop.classList.add('hover'); };
  drop.ondragleave = () => drop.classList.remove('hover');
  drop.ondrop = event => {
    event.preventDefault();
    drop.classList.remove('hover');
    choose(event.dataTransfer?.files);
  };

  // The sample is drawn locally, so even the first trial needs no image request.
  function drawSample() {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 800;
    const ctx = canvas.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 0, 650);
    sky.addColorStop(0, '#8179e6');
    sky.addColorStop(1, '#ffcfac');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 1200, 800);
    ctx.fillStyle = '#fff4be';
    ctx.beginPath();
    ctx.arc(820, 290, 125, 0, Math.PI*2);
    ctx.fill();
    for (const [color, path] of [
      ['#5a579e', 'M0 350 L220 145 L560 440 L760 327 L940 396 L1200 215 V800 H0Z'],
      ['#2d897b', 'M0 320 Q300 312 640 580 Q880 315 1200 410 V800 H0Z'],
      ['#9cf1d6', 'M0 570 Q200 410 480 620 Q680 710 940 544 L1200 454 V800 H0Z'],
      ['#193f53', 'M0 690 Q320 450 740 715 Q1030 525 1200 594 V800 H0Z']
    ]) {
      ctx.fillStyle = color;
      ctx.fill(new Path2D(path));
    }
    return canvas;
  }
  sample.onclick = async () => {
    const request = ++selection;
    const mime = document.body.dataset.sample === 'webp' ? 'image/webp' : 'image/jpeg';
    try {
      const canvas = drawSample();
      const encode = type => new Promise(resolve => canvas.toBlob(resolve, type, 0.94));
      // Some browsers silently encode PNG when the requested codec is unavailable.
      let blob = await encode(mime).catch(() => null);
      if (!blob?.size || !extensions.has(blob.type)) blob = await encode('image/png');
      if (request !== selection) return;
      const ext = extensions.get(blob?.type);
      if (!ext || !blob.size) throw new Error();
      select(new File([blob], 'Sunlit hills.' + ext, {type:blob.type}));
      if (blob.type !== mime) message('Your browser made a ' + ext.toUpperCase() + ' sample.');
    } catch {
      if (request === selection) message('Could not load the sample. Try choosing an image.', true);
    }
  };
  save.onclick = async () => {
    if (busy || !file || downloadUrl) return;
    const setBusy = value => {
      busy = value;
      for (const el of [...outputs, save, find('clear')]) el.disabled = value;
    };
    const target = format();
    setBusy(true);
    message('Converting on this device…');
    try {
      const converted = await window.convertPhoto(file, target);
      const stem = file.name.replace(/\.[^.]*$/, '').replace(/[\u0000-\u001f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, '_').trim().slice(0, 90);
      again.download = (stem || 'photo') + '-converted.' + target;
      downloadUrl = URL.createObjectURL(converted);
      again.href = downloadUrl;
      result.hidden = false;
      save.hidden = true;
      message('Your ' + target.toUpperCase() + ' is ready. If the download didn’t start, use Download again.');
      // Keep a normal, user-initiated download available even when an automatic click is blocked.
      again.focus({preventScroll:true});
      again.click();
    } catch (err) {
      if (!downloadUrl) message(err.message || 'Try another image or a different output format.', true);
    } finally {
      setBusy(false);
    }
  };
  window.addEventListener('pagehide', event => {
    if (!event.persisted) clearResult();
  });
  updateFormat();
})();
