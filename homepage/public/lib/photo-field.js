// A photo picker for dialogs. On a phone it offers the camera or the gallery.
// value() is undefined if nothing changed, null if the photo was removed, or
// the new photo as a small JPEG data URL.

export function photoField({ h }, current) {
  let value;
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: pick });
  const img = h('img', { alt: '', style: { width: '96px', height: '96px', objectFit: 'cover', borderRadius: '12px' } });
  const choose = h('button', { type: 'button', class: 'btn', onClick: () => input.click() });
  const remove = h('button', { type: 'button', class: 'btn', onClick: () => { value = null; show(null); } }, 'Remove');
  const error = h('span', { class: 'card-error small', role: 'alert' });
  const el = h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } }, img, choose, remove, error, input);

  function show(src) {
    img.hidden = remove.hidden = !src;
    if (src) img.src = src;
    choose.textContent = src ? 'Change photo' : '📷 Add a photo';
  }

  async function pick() {
    const [file] = input.files;
    if (!file) return;
    error.textContent = '';
    try {
      const image = await createImageBitmap(file);
      const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
      const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; // see-through pictures would turn black
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(image, 0, 0, canvas.width, canvas.height);
      image.close();
      value = canvas.toDataURL('image/jpeg', 0.8);
      show(value);
    } catch {
      error.textContent = 'That picture could not be opened.';
    }
    input.value = '';
  }

  show(current && `/photos/${current}`);
  return { el, value: () => value };
}
