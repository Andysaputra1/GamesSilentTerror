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
});
