/** Gives jsdom's dialog element the two methods it lacks; they only track `open`. */
export function stubDialogMethods(): void {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
}
