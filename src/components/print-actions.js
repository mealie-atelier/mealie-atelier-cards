/** Manage print settings and open user-configured print output. */
export const printActionMethods = {
  /** One shopping row as printed: Mealie's text for structured items, the stored text otherwise. */
  _shoppingPrintText(item) {
    return (
      shoppingItemText(item, this._language) || item.display || item.note || item.food?.name || ""
    );
  },
  _openPrint(kind) {
    this._printKind = kind;
    this._modal = "print";
    this._render();
  },
  _print() {
    const kind = this._printKind;
    if (kind === "recipe" && !this._detail) return;
    const all = asArray(this._data.shopping?.lists);
    if (kind === "shopping" && !all.length) {
      this._error = this.t("addListFirst");
      this._render();
      return;
    }
    const popup = window.open("", "_blank");
    if (!popup) {
      this._error = this.t("uiAllowPopupsToOpenThePrintPreview");
      this._render();
      return;
    }
    const html = buildPrintDocument(kind, {
      recipe: this._detail,
      shopping: this._data.shopping && {
        ...this._data.shopping,
        items: asArray(this._data.shopping.items).map((item) => ({
          ...item,
          display: shoppingItemText(item, this._language) || item.display,
          parts: this._shoppingParts(item),
        })),
      },
      mealplan: this._plannedMeals(),
      activeList: this._activeList || String(all[0]?.id || ""),
      weekStart: this._weekStart,
      weekDays: this._config.week_days,
      locale: this._locale,
      settings: this._design,
      translate: (key, values) => this.t(key, values),
      servings: kind === "recipe" ? this._servingsPrintContext() : null,
    });
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    wirePrintToolbar(popup);
  },
};
