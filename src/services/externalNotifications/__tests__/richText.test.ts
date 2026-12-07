import { describe, expect, it, vi } from 'vitest';
import {
    AUTHORIZED_PLACEHOLDERS,
    applyInlineStyleToRange,
    applyLineStyleToRange,
    compileZaloRichText,
    insertTextAtOffset,
    inspectFormattingAtRange,
    renderNotificationTemplate,
    serializeZaloRichLines,
} from '../index';
import { createZaloDeliveryAdapter } from '../../../../cloudflare/external-notifications/zaloAdapter';

describe('Zalo rich text compiler & editor operations', () => {
    it('compiles bold, italic, underline, strike, color, font size, lists, and indents into exact UTF-16 text_styles', () => {
        const base = 'New homework\nRead chapter 1\nSubmit on time';
        let markup = applyInlineStyleToRange(base, 0, 12, { kind: 'toggle', code: 'b' });
        markup = applyInlineStyleToRange(markup, 0, 12, { kind: 'color', code: 'c_db342e' });
        markup = applyInlineStyleToRange(markup, 0, 12, { kind: 'fontSize', code: 'f_18' });
        markup = applyInlineStyleToRange(markup, 13, 27, { kind: 'toggle', code: 'i' });
        markup = applyInlineStyleToRange(markup, 13, 27, { kind: 'toggle', code: 'u' });
        markup = applyLineStyleToRange(markup, 13, 42, { kind: 'toggleList', code: 'lst_1' });
        markup = applyLineStyleToRange(markup, 28, 42, { kind: 'indent', delta: 1 });

        const compiled = compileZaloRichText(markup);
        expect(compiled.text).toBe(base);
        expect(compiled.hasFormatting).toBe(true);
        expect(compiled.textStyles).toEqual([
            { start: 0, len: 12, st: ['b', 'f_18', 'c_db342e'] },
            { start: 13, len: 14, st: ['i', 'u'] },
            { start: 13, len: 14, st: ['lst_1'] },
            { start: 28, len: 14, st: ['lst_1', 'ind_1'] },
        ]);

        const fmt = inspectFormattingAtRange(markup, 0, 12);
        expect(fmt.bold).toBe(true);
        expect(fmt.color).toBe('c_db342e');
        expect(fmt.fontSize).toBe('f_18');
    });

    it('computes accurate UTF-16 text_styles offsets after placeholder substitution', () => {
        const template =
            '<z st="b,c_15a85f">{{homeworkTitle}}</z> due <z st="u">{{dueDate}}</z> — {{homeworkLink}}';
        const result = renderNotificationTemplate({
            eventKind: 'homework_assigned',
            scope: 'group_class',
            customTemplate: template,
            values: {
                homeworkTitle: 'IELTS Writing Task 2',
                dueDate: 'Dec 10, 2026',
                homeworkLink: 'https://luyentap-zalo-qa-20261207.web.app/student/homework/hw-1',
            },
            includesGroupDestination: true,
        });

        expect(result.isValid).toBe(true);
        expect(result.text).toBe(
            'IELTS Writing Task 2 due Dec 10, 2026 — https://luyentap-zalo-qa-20261207.web.app/student/homework/hw-1',
        );
        expect(result.textStyles).toEqual([
            { start: 0, len: 'IELTS Writing Task 2'.length, st: ['b', 'c_15a85f'] },
            {
                start: 'IELTS Writing Task 2 due '.length,
                len: 'Dec 10, 2026'.length,
                st: ['u'],
            },
        ]);
    });

    it('inserts placeholders at caret while preserving surrounding formatting', () => {
        const bolded = applyInlineStyleToRange('Hello !', 0, 7, { kind: 'toggle', code: 'b' });
        const inserted = insertTextAtOffset(bolded, 6, 6, '{{className}}');
        expect(compileZaloRichText(inserted.markup).text).toBe('Hello {{className}}!');
        expect(compileZaloRichText(inserted.markup).textStyles).toEqual([
            { start: 0, len: 'Hello {{className}}!'.length, st: ['b'] },
        ]);
    });

    it('serializes embedded span newlines as separate rich lines with the same list and indent', () => {
        const markup = serializeZaloRichLines([{
            listStyle: 'lst_1',
            indent: 'ind_2',
            spans: [{ text: 'First\r\n\nSecond', styles: ['b'] }, { text: ' line', styles: [] }],
        }]);
        expect(markup.split('\n')).toEqual([
            '<z-line st="lst_1,ind_2"><z st="b">First</z></z-line>',
            '<z-line st="lst_1,ind_2"></z-line>',
            '<z-line st="lst_1,ind_2"><z st="b">Second</z> line</z-line>',
        ]);
        expect(compileZaloRichText(markup).text).toBe('First\n\nSecond line');
    });

    it.each(AUTHORIZED_PLACEHOLDERS)('formats an entire %s token when only part of it is selected', (name) => {
        const token = `{{${name}}}`;
        const markup = applyInlineStyleToRange(`Hi\nOpen ${token}!`, 10, 12, { kind: 'toggle', code: 'b' });
        expect(markup).toBe(`Hi\nOpen <z st="b">${token}</z>!`);
        expect(applyInlineStyleToRange(markup, 12, 14, { kind: 'clear' })).toBe(`Hi\nOpen ${token}!`);
    });

    it.each([
        'See https://example.com',
        'See www.example.com',
        'See /student/homework/hw-1',
        'See //example.com',
        'Read ht<z st="b">tps://</z>example.com',
    ])('rejects literal links in template %s', (customTemplate) => {
        const result = renderNotificationTemplate({
            eventKind: 'homework_assigned', scope: 'individual', customTemplate,
            values: {}, includesGroupDestination: false,
        });
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('Message text must use {{homeworkLink}} for the homework link.');
    });

    it('forwards text_styles to Zalo Bot API sendMessage payload when present', async () => {
        const fetchMock = vi.fn(async () =>
            new Response(
                JSON.stringify({ ok: true, result: { message_id: 'msg-styled-1', date: 123456 } }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        );

        const adapter = createZaloDeliveryAdapter({
            token: 'test-bot-token',
            allowlist: {
                schemaVersion: 1,
                project: 'luyentap-zalo-qa-20261207',
                environment: 'disposable-spare',
                policy: 'deny-by-default',
                emailAllowlist: [],
                zaloUserIdAllowlist: [],
                zaloGroupIdAllowlist: ['zgr-test'],
                blockedEmailDomains: ['test.com'],
                blockedEmailAddresses: ['student@test.com'],
            },
            fetchImpl: fetchMock as unknown as typeof fetch,
        });

        const styles = [{ start: 0, len: 5, st: ['b', 'c_db342e'] as const }];
        const res = await adapter.sendMessage({
            kind: 'zalo-group',
            chatId: 'zgr-test',
            text: 'Hello class',
            textStyles: styles,
        });

        expect(res.status).toBe('accepted');
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(JSON.parse(String(init.body))).toEqual({
            chat_id: 'zgr-test',
            text: 'Hello class',
            text_styles: styles,
        });
    });
});
