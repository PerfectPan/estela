type HeadingProps = { id: string; eyebrow: string; title: string; lead?: string };

export const SectionHeading = ({ id, eyebrow, title, lead }: HeadingProps) => (
  <div className="max-w-[760px]">
    <p className="eyebrow mb-4">{eyebrow}</p>
    <h2 id={id} className="section-title">
      {title}
    </h2>
    {lead ? <p className="mt-5 max-w-[640px] text-[16px] leading-relaxed text-muted-foreground">{lead}</p> : null}
  </div>
);
