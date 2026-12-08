function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function anchor(text, href) {
  const url = new URL(href, location.href);
  if (!["http:", "https:"].includes(url.protocol)) return "";
  const node = element("a", text);
  node.href = url.href;
  return node;
}

const state = document.getElementById("library-status");
const container = document.getElementById("models");

fetch("./data/publications.json").then((response) => {
  if (!response.ok) throw new Error("The model records are temporarily unavailable.");
  return response.json();
}).then(({ models }) => {
  for (const model of models) {
    const card = element("article", "", "quest-card library-card");
    card.append(element("p", model.file ? "3D preview" : "Source archive", "step-label"));
    card.append(element("h2", model.title), element("p", model.description));
    if (model.previewNotes) card.append(element("p", model.previewNotes, "small-note"));
    if (model.license) card.append(element("p", model.license, "small-note"));
    const actions = element("div", "", "library-actions");
    if (model.file) actions.append(anchor("Open in viewer ↗", "./?model=" + encodeURIComponent(model.id)));
    if (model.sourceHref) actions.append(anchor("Source and license ↗", model.sourceHref));
    card.append(actions);
    container.append(card);
  }
  state.hidden = true;
}).catch((error) => { state.textContent = error.message; });
