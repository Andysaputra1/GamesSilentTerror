import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { Documentation } from './documentation';

describe('URL-only documentation', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('opens the document map without a login or backend request', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dokumentasi', Documentation);
    const frame = harness.routeNativeElement!.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe('/dokumen/peta-dokumen.html');
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    TestBed.inject(HttpTestingController).expectNone(() => true);
  });

  it('supports a direct NLG link and changing documents on the same route', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dokumentasi/kode-nlg', Documentation);
    expect(harness.routeNativeElement!.querySelector('iframe')!.getAttribute('src')).toBe(
      '/dokumen/kode-nlg.html',
    );
    await harness.navigateByUrl('/dokumentasi/kode-fuzzy', Documentation);
    expect(harness.routeNativeElement!.querySelector('iframe')!.getAttribute('src')).toBe(
      '/dokumen/kode-fuzzy.html',
    );
  });

  it('rejects document names outside the bundled allowlist', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dokumentasi/https%3A%2F%2Fexample.com', Documentation);
    expect(harness.routeNativeElement!.querySelector('iframe')).toBeNull();
    expect(harness.routeNativeElement!.textContent).toContain('Dokumen tidak ditemukan');
    expect(harness.routeNativeElement!.querySelector('a')!.getAttribute('href')).toBe(
      '/dokumentasi',
    );
  });

  it('accepts the alternate spelling from the shared URL', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dokuemntais', Documentation);
    expect(TestBed.inject(Router).url).toBe('/dokumentasi');
  });
});
