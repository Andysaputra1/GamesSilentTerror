import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { GameService, SurveyStatus } from '../game.service';
import { SurveyForm } from './survey-form';

const status: SurveyStatus = {
  match_id: 'match-1',
  submitted: false,
  questions: [
    {
      id: 1,
      code: 'seru',
      prompt: 'Seberapa seru?',
      kind: 'stars',
      scale_min: 1,
      scale_max: 6,
      label_min: 'Bosan',
      label_max: 'Seru',
      options: [],
      required: true,
    },
    {
      id: 2,
      code: 'komentar',
      prompt: 'Komentar',
      kind: 'text',
      scale_min: 1,
      scale_max: 6,
      label_min: null,
      label_max: null,
      options: [],
      required: false,
    },
  ],
};

describe('SurveyForm', () => {
  function create(survey = status): { fixture: ComponentFixture<SurveyForm>; form: SurveyForm } {
    TestBed.configureTestingModule({ imports: [SurveyForm], providers: [provideHttpClient()] });
    const fixture = TestBed.createComponent(SurveyForm);
    fixture.componentRef.setInput('code', 'ABC123');
    fixture.componentRef.setInput('survey', survey);
    fixture.detectChanges();
    return { fixture, form: fixture.componentInstance };
  }

  // Pertanyaan wajib harus dijawab dulu; jawaban dikirim sekali lalu event submitted dipancarkan.
  it('requires mandatory answers, then submits once and reports success', () => {
    const { fixture, form } = create();
    const submit = vi
      .spyOn(TestBed.inject(GameService), 'submitSurvey')
      .mockReturnValue(of({ submitted: true, answers: 1 }));
    const done = vi.fn();
    form.submitted.subscribe(done);
    expect(form.complete).toBe(false);
    const [stars] = status.questions;
    form.setAnswer(stars, 5);
    expect(form.isSelected(stars, 4)).toBe(true);
    expect(form.isSelected(stars, 6)).toBe(false);
    expect(form.complete).toBe(true);
    form.submit();
    expect(submit).toHaveBeenCalledWith('ABC123', 'match-1', [{ question_id: 1, value: 5 }]);
    expect(done).toHaveBeenCalledTimes(1);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.survey-question').length).toBe(2);
  });

  it('selects one native rating, updates progress, and submits optional comments', async () => {
    const { fixture, form } = create();
    await fixture.whenStable();
    const submit = vi
      .spyOn(TestBed.inject(GameService), 'submitSurvey')
      .mockReturnValue(of({ submitted: true, answers: 2 }));
    const page = fixture.nativeElement as HTMLElement;
    const ratings = [...page.querySelectorAll<HTMLInputElement>('.rating-input')];
    const button = page.querySelector<HTMLButtonElement>('.submit-survey')!;

    expect(ratings).toHaveLength(6);
    expect(ratings.every((input) => input.type === 'radio')).toBe(true);
    expect(button.disabled).toBe(true);
    expect(form.progress).toBe(0);
    expect(page.querySelectorAll('.question-answered')).toHaveLength(0);

    ratings[4].click();
    fixture.detectChanges();
    expect(form.answers[1]?.value).toBe(5);
    expect(ratings.filter((input) => input.checked)).toEqual([ratings[4]]);
    expect(form.answeredCount).toBe(1);
    expect(form.requiredCount).toBe(1);
    expect(form.progress).toBe(100);
    expect(button.disabled).toBe(false);
    expect(page.querySelectorAll('.question-answered')).toHaveLength(1);

    const comment = page.querySelector<HTMLTextAreaElement>('textarea')!;
    comment.value = 'Botnya seru, lanjutkan!';
    comment.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    expect(form.answers[2]?.text).toBe('Botnya seru, lanjutkan!');
    expect(form.progress).toBe(100);

    button.click();
    expect(submit).toHaveBeenCalledWith('ABC123', 'match-1', [
      { question_id: 1, value: 5 },
      { question_id: 2, text: 'Botnya seru, lanjutkan!' },
    ]);
  });

  it('counts required numeric, choice, and text answers without counting optional comments', () => {
    const questions: SurveyStatus['questions'] = [
      status.questions[0],
      { ...status.questions[0], id: 3, kind: 'scale', scale_min: 0, scale_max: 3 },
      { ...status.questions[0], id: 4, kind: 'choice', options: ['Ya', 'Tidak'] },
      { ...status.questions[1], id: 5, required: true },
      status.questions[1],
    ];
    const { form } = create({ ...status, questions });

    expect(form.requiredCount).toBe(4);
    expect(form.answeredCount).toBe(0);
    form.setText(questions[4], 'Komentar tambahan');
    expect(form.answeredCount).toBe(0);
    form.setAnswer(questions[0], 6);
    form.setAnswer(questions[1], 0);
    form.setText(questions[2], 'Ya');
    form.setText(questions[3], '   ');
    expect(form.answeredCount).toBe(3);
    expect(form.progress).toBe(75);
    expect(form.complete).toBe(false);
    expect(form.scaleValues(questions[1])).toEqual([0, 1, 2, 3]);

    form.setText(questions[3], 'Penjelasan singkat');
    expect(form.answeredCount).toBe(4);
    expect(form.progress).toBe(100);
    expect(form.complete).toBe(true);
    form.setText(questions[2], ' ');
    expect(form.progress).toBe(75);
    expect(form.complete).toBe(false);
  });

  it('allows an optional-only survey without dividing progress by zero', () => {
    const { form } = create({ ...status, questions: [status.questions[1]] });
    expect(form.requiredCount).toBe(0);
    expect(form.answeredCount).toBe(0);
    expect(form.progress).toBe(100);
    expect(form.complete).toBe(true);
  });

  it('marks the form busy and freezes answers until the request finishes', () => {
    const { fixture, form } = create();
    const response = new Subject<{ submitted: boolean; answers: number }>();
    const submit = vi.spyOn(TestBed.inject(GameService), 'submitSurvey').mockReturnValue(response);
    const done = vi.fn();
    form.submitted.subscribe(done);
    form.setAnswer(status.questions[0], 3);
    form.submit();
    form.submit();
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    const inputs = [...page.querySelectorAll<HTMLInputElement>('input')];
    expect(submit).toHaveBeenCalledTimes(1);
    expect(page.querySelector('form')?.getAttribute('aria-busy')).toBe('true');
    expect(inputs.every((input) => input.matches(':disabled'))).toBe(true);
    expect(page.querySelector('textarea')?.matches(':disabled')).toBe(true);
    expect(page.querySelector<HTMLButtonElement>('.submit-survey')?.disabled).toBe(true);

    response.next({ submitted: true, answers: 1 });
    response.complete();
    fixture.detectChanges();
    expect(done).toHaveBeenCalledTimes(1);
    expect(page.querySelector('form')?.getAttribute('aria-busy')).toBe('false');
    expect(inputs.every((input) => !input.matches(':disabled'))).toBe(true);
    expect(page.querySelector('textarea')?.matches(':disabled')).toBe(false);
  });

  // 409 = sudah dikirim dari tab lain: dianggap selesai; galat lain tampil dan boleh dicoba lagi.
  it('treats an already submitted survey as done and shows other errors', () => {
    const { form } = create();
    const api = TestBed.inject(GameService);
    const done = vi.fn();
    form.submitted.subscribe(done);
    form.setAnswer(status.questions[0], 3);
    vi.spyOn(api, 'submitSurvey').mockReturnValue(
      throwError(() => ({ status: 409, error: { detail: 'Sudah dikirim.' } })),
    );
    form.submit();
    expect(done).toHaveBeenCalledTimes(1);
    vi.spyOn(api, 'submitSurvey').mockReturnValue(throwError(() => ({ status: 0, error: null })));
    form.submit();
    expect(done).toHaveBeenCalledTimes(1);
    expect(form.error).toBe('Survei gagal dikirim. Coba lagi.');
    expect(form.sending).toBe(false);
  });

  it('collects other-choice details and clears them when a preset is chosen', async () => {
    const choice = {
      ...status.questions[1],
      kind: 'choice' as const,
      options: ['Lebih cepat', 'Lebih berempati', 'Lainnya'],
    };
    const { fixture, form } = create({ ...status, questions: [choice] });
    const submit = vi
      .spyOn(TestBed.inject(GameService), 'submitSurvey')
      .mockReturnValue(of({ submitted: true, answers: 1 }));
    const buttons = fixture.nativeElement.querySelectorAll('input[type="radio"]');
    const send = fixture.nativeElement.querySelector('.submit-survey') as HTMLButtonElement;
    expect(send.disabled).toBe(false); // Harapan Bot NPC boleh dilewati.

    buttons[2].click();
    fixture.detectChanges();
    await fixture.whenStable();
    const details = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(details.maxLength).toBe(991);
    expect(buttons[2].checked).toBe(true);
    expect(send.disabled).toBe(true);
    form.submit();
    expect(submit).not.toHaveBeenCalled();

    details.value = '   ';
    details.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(send.disabled).toBe(true);

    details.value = 'Lebih pintar membaca situasi';
    details.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(send.disabled).toBe(false);
    form.submit();
    expect(submit).toHaveBeenLastCalledWith('ABC123', 'match-1', [
      { question_id: choice.id, text: 'Lainnya: Lebih pintar membaca situasi' },
    ]);

    buttons[0].click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    expect(buttons[2].checked).toBe(false);
    form.submit();
    expect(submit).toHaveBeenLastCalledWith('ABC123', 'match-1', [
      { question_id: choice.id, text: 'Lebih cepat' },
    ]);
  });

  // Pertanyaan wajib: Lainnya tanpa isian belum dianggap menjawab. Pilihan biasa tanpa opsi Lainnya
  // tidak pernah membuka isian, walau teksnya kebetulan diawali "Lainnya: ".
  it('requires other-choice details on mandatory questions only when the option exists', async () => {
    const base = { ...status.questions[1], kind: 'choice' as const, required: true };
    const withOther = { ...base, id: 7, options: ['Ya', 'Lainnya'] };
    const withoutOther = { ...base, id: 8, options: ['Ya', 'Tidak'] };
    const { fixture, form } = create({ ...status, questions: [withOther, withoutOther] });
    const radios = fixture.nativeElement.querySelectorAll('input[type="radio"]');
    const send = fixture.nativeElement.querySelector('.submit-survey') as HTMLButtonElement;
    radios[1].click(); // Lainnya
    radios[3].click(); // Tidak
    fixture.detectChanges();
    await fixture.whenStable();
    expect(send.disabled).toBe(true);
    const details = fixture.nativeElement.querySelectorAll('textarea');
    expect(details.length).toBe(1);
    details[0].value = 'Kadang-kadang';
    details[0].dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(send.disabled).toBe(false);
    form.setText(withoutOther, 'Lainnya: bukan opsi');
    expect(form.isOtherSelected(withoutOther)).toBe(false);
  });

  // Lainnya di pertanyaan opsional tidak lagi mengunci tombol kirim: pilihan bisa dikosongkan, dan nomor pertanyaan
  // yang belum lengkap tampil di dekat tombol.
  it('lets an optional choice be cleared and names incomplete questions', async () => {
    const choice = {
      ...status.questions[1],
      kind: 'choice' as const,
      options: ['Lebih cepat', 'Lainnya'],
    };
    const { fixture, form } = create({ ...status, questions: [status.questions[0], choice] });
    const changes = vi.fn();
    form.answersChange.subscribe(changes);
    const page = fixture.nativeElement as HTMLElement;
    const send = page.querySelector('.submit-survey') as HTMLButtonElement;
    expect(page.querySelector('.incomplete-note')?.textContent).toContain('belum lengkap: 1.');
    expect(page.querySelector('.clear-answer')).toBeNull();

    form.setAnswer(status.questions[0], 4);
    (page.querySelectorAll('input[type="radio"]')[1] as HTMLInputElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(send.disabled).toBe(true);
    expect(page.querySelector('.incomplete-note')?.textContent).toContain('belum lengkap: 2.');

    (page.querySelector('.clear-answer') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(form.answers[choice.id]).toBeUndefined();
    expect(changes).toHaveBeenLastCalledWith({ 1: { value: 4 } });
    expect(page.querySelector('textarea')).toBeNull();
    expect(page.querySelector('.incomplete-note')).toBeNull();
    expect(page.querySelector('.clear-answer')).toBeNull();
    expect(send.disabled).toBe(false);
  });
});
