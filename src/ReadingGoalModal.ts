import { App, Modal, Setting } from 'obsidian';
import LibrarianPlugin from './main';
import { getReadingGoal, setReadingGoal } from './settings';

/** Sets or removes the reading goal for one year. */
export class ReadingGoalModal extends Modal {
    constructor(app: App, private plugin: LibrarianPlugin, private year: string, private onSaved: () => void) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: `Reading goal for ${this.year}` });

        const current = getReadingGoal(this.plugin.settings, this.year);
        let value = current?.toString() ?? '';
        const save = async (goal: number | null) => {
            setReadingGoal(this.plugin.settings, this.year, goal);
            await this.plugin.saveSettings();
            this.close();
            this.onSaved();
        };

        new Setting(contentEl)
            .setName('Books')
            .addText(text => {
                text.inputEl.type = 'number';
                text.inputEl.min = '1';
                text.setPlaceholder('50').setValue(value).onChange(next => { value = next; });
                text.inputEl.addEventListener('keydown', event => {
                    if (event.key === 'Enter') submit.buttonEl.click();
                });
                window.setTimeout(() => text.inputEl.focus(), 0);
            });

        const buttons = new Setting(contentEl);
        if (current !== null && this.year !== new Date().getFullYear().toString()) {
            buttons.addButton(btn => btn.setButtonText('Remove goal').onClick(() => void save(null)));
        }
        let submit!: { buttonEl: HTMLButtonElement };
        buttons.addButton(btn => {
            submit = btn;
            btn.setButtonText('Save').setCta().onClick(() => {
                const goal = parseInt(value);
                if (goal > 0) void save(goal);
            });
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}
